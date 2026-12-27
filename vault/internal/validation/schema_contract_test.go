package validation

import (
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"

	_ "github.com/cornworld/vanblog/pb_migrations"
	"github.com/pocketbase/pocketbase"
)

var displayNumberCallRE = regexp.MustCompile(`\bDisplayNumber\([^,]+,\s*"([^"]+)"\)`)

// TestDisplayNumberKeysAcceptedByZodSchema enforces the Go ↔ SDK contract
// (CORN-17 #46): every site.displayOptions key read by vault/internal via
// site.DisplayNumber(...) must be accepted by DisplayOptionsSchema.strict()
// in runtime/core-schema/models.js so saving site settings never fails Goja
// runtime validation.
func TestDisplayNumberKeysAcceptedByZodSchema(t *testing.T) {
	internalRoot := ".."
	keySet := map[string]bool{}
	err := filepath.WalkDir(internalRoot, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() || !strings.HasSuffix(d.Name(), ".go") || strings.HasSuffix(d.Name(), "_test.go") {
			return nil
		}
		raw, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		for _, m := range displayNumberCallRE.FindAllSubmatch(raw, -1) {
			keySet[string(m[1])] = true
		}
		return nil
	})
	if err != nil {
		t.Fatalf("walk internal/: %v", err)
	}
	if len(keySet) == 0 {
		t.Fatal("expected at least one site.DisplayNumber call in vault/internal/")
	}

	js, err := os.ReadFile(filepath.Join("..", "..", "..", "runtime", "core-schema", "models.js"))
	if err != nil {
		t.Skipf("core schema bundle not found (run pnpm build:models): %v", err)
	}

	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: t.TempDir()})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("bootstrap: %v", err)
	}
	t.Cleanup(func() { _ = app.ClearBootstrap() })
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("vault migrations: %v", err)
	}
	if err := RegisterWithSources(app, &fixtureSource{script: string(js)}, nil); err != nil {
		t.Fatalf("register zod bridge: %v", err)
	}

	siteRec, err := app.FindFirstRecordByFilter("site", "")
	if err != nil {
		t.Fatalf("find site record: %v", err)
	}

	var opts map[string]any
	if raw := siteRec.GetString("displayOptions"); raw != "" {
		if err := json.Unmarshal([]byte(raw), &opts); err != nil {
			t.Fatalf("unmarshal existing displayOptions: %v", err)
		}
	}
	if opts == nil {
		opts = map[string]any{}
	}

	keys := make([]string, 0, len(keySet))
	for k := range keySet {
		keys = append(keys, k)
		opts[k] = 7
	}
	sort.Strings(keys)

	encoded, err := json.Marshal(opts)
	if err != nil {
		t.Fatalf("marshal displayOptions: %v", err)
	}
	siteRec.Set("displayOptions", string(encoded))
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("site.displayOptions with Go DisplayNumber keys %v rejected by DisplayOptionsSchema.strict(): %v", keys, err)
	}
}
