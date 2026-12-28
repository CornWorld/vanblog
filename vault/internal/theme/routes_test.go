package theme

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	_ "github.com/cornworld/vanblog/pb_migrations"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
)

// writeThemeMeta creates a runnable theme dir (theme.json + dist/server/
// entry.mjs) so ResolveDir can resolve it.
func writeThemeMeta(t *testing.T, dir, name string) {
	t.Helper()
	root := filepath.Join(dir, name)
	if err := os.MkdirAll(filepath.Join(root, "dist", "server"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "theme.json"), []byte(`{"name":"`+name+`"}`+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "dist", "server", "entry.mjs"), []byte("export const handler = async () => {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}

// writePartialThemeMeta creates a dir with theme.json but NO built dist —
// simulating an interrupted/broken install. It must not shadow a runnable
// builtin for palette resolution.
func writePartialThemeMeta(t *testing.T, dir, name string) {
	t.Helper()
	root := filepath.Join(dir, name)
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "theme.json"), []byte(`{"name":"`+name+`"}`+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}

// TestResolveDir_UserWinsOnCollision locks the merge precedence: a user theme
// whose name collides with a builtin resolves to the USER dir (the same
// contract as serveThemes, theme-host core.mjs and Caddy buildStaticRoutes),
// while builtin-only themes still resolve to the builtin dir.
func TestResolveDir_UserWinsOnCollision(t *testing.T) {
	builtin := t.TempDir()
	user := t.TempDir()
	writeThemeMeta(t, builtin, "dup")
	writeThemeMeta(t, builtin, "base")
	writeThemeMeta(t, user, "dup") // user dup shadows builtin dup
	writeThemeMeta(t, user, "custom")

	t.Setenv("VANBLOG_THEMES_DIR", user)
	t.Setenv("VANBLOG_THEMES_BUILTIN_DIR", builtin)

	if got := ResolveDir("dup"); got != filepath.Join(user, "dup") {
		t.Errorf("dup: want user dir %s, got %s", filepath.Join(user, "dup"), got)
	}
	if got := ResolveDir("base"); got != filepath.Join(builtin, "base") {
		t.Errorf("base: want builtin dir %s, got %s", filepath.Join(builtin, "base"), got)
	}
	if got := ResolveDir("custom"); got != filepath.Join(user, "custom") {
		t.Errorf("custom: want user dir %s, got %s", filepath.Join(user, "custom"), got)
	}
	if got := ResolveDir("nope"); got != "" {
		t.Errorf("nope: want empty, got %s", got)
	}
}

// TestResolveDir_RejectsInvalidNames is the path-traversal guard: names that
// are not valid theme identifiers (empty, parent/absolute paths, or anything
// that cannot come from the pack CLI's installer) never probe the filesystem.
func TestResolveDir_RejectsInvalidNames(t *testing.T) {
	t.Setenv("VANBLOG_THEMES_DIR", t.TempDir())
	t.Setenv("VANBLOG_THEMES_BUILTIN_DIR", t.TempDir())
	for _, name := range []string{"", "..", "../etc", "a/../b", "/abs/path", "Bad Name", "UPPER", "a b"} {
		if got := ResolveDir(name); got != "" {
			t.Errorf("ResolveDir(%q): want empty, got %s", name, got)
		}
	}
}

// TestResolveDir_PartialUserDoesNotShadowBuiltin locks the eligibility
// criterion: a user dir with only theme.json (no built dist/server/entry.mjs)
// must NOT shadow a runnable builtin for palette resolution — ResolveDir and
// serveThemes/theme-host share the same "runnable" test.
func TestResolveDir_PartialUserDoesNotShadowBuiltin(t *testing.T) {
	builtin := t.TempDir()
	user := t.TempDir()
	writeThemeMeta(t, builtin, "dup")        // runnable builtin
	writePartialThemeMeta(t, user, "dup")    // broken user copy (theme.json only)
	writePartialThemeMeta(t, user, "custom") // broken user-only theme

	t.Setenv("VANBLOG_THEMES_DIR", user)
	t.Setenv("VANBLOG_THEMES_BUILTIN_DIR", builtin)

	if got := ResolveDir("dup"); got != filepath.Join(builtin, "dup") {
		t.Errorf("dup: broken user copy must not shadow builtin; want %s, got %s", filepath.Join(builtin, "dup"), got)
	}
	if got := ResolveDir("custom"); got != "" {
		t.Errorf("custom: partial user-only theme must not resolve; want empty, got %s", got)
	}
}

// TestSaveThemeSettings_ConcurrentPartialUpdatesPreserved guards CORN-17 #41:
// two concurrent admin PUTs updating different keys must preserve both keys.
func TestSaveThemeSettings_ConcurrentPartialUpdatesPreserved(t *testing.T) {
	tmpDir := t.TempDir()
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("Migrations: %v", err)
	}

	themesDir := t.TempDir()
	themeRoot := filepath.Join(themesDir, "demo")
	if err := os.MkdirAll(filepath.Join(themeRoot, "dist", "server"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(themeRoot, "dist", "server", "entry.mjs"), []byte("export {};"), 0o644); err != nil {
		t.Fatal(err)
	}
	themeJSON := `{"name":"demo","settings":{"keyA":{"type":"string","default":""},"keyB":{"type":"string","default":""}}}`
	if err := os.WriteFile(filepath.Join(themeRoot, "theme.json"), []byte(themeJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("VANBLOG_THEMES_DIR", themesDir)
	t.Setenv("VANBLOG_THEMES_BUILTIN_DIR", t.TempDir())

	usersCol, _ := app.FindCollectionByNameOrId("users")
	adminUser := core.NewRecord(usersCol)
	adminUser.Set("role", "admin")

	put := func(body map[string]any) error {
		raw, _ := json.Marshal(map[string]any{"values": body})
		req := httptest.NewRequest(http.MethodPut, "/api/vanblog/theme-settings/demo", bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		req.SetPathValue("theme", "demo")
		ev := &core.RequestEvent{App: app, Auth: adminUser, Request: req, Response: httptest.NewRecorder()}
		return handleSaveThemeSettings(ev)
	}

	var wg sync.WaitGroup
	errs := make(chan error, 2)
	wg.Add(2)
	go func() { defer wg.Done(); errs <- put(map[string]any{"keyA": "valA"}) }()
	go func() { defer wg.Done(); errs <- put(map[string]any{"keyB": "valB"}) }()
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent save failed: %v", err)
		}
	}

	got, err := storedSettingsValues(app, "demo")
	if err != nil {
		t.Fatalf("storedSettingsValues: %v", err)
	}
	if got["keyA"] != "valA" || got["keyB"] != "valB" {
		t.Fatalf("concurrent update lost a key: got %+v, want keyA=valA & keyB=valB", got)
	}
}

// TestSaveThemeSettingsEnforcesMergedTotalBudget guards CORN-17 #109: two
// partial writes that each stay under 256 KiB individually must be rejected
// with 400 when their merged JSON object exceeds settingsTotalMaxBytes.
func TestSaveThemeSettingsEnforcesMergedTotalBudget(t *testing.T) {
	tmpDir := t.TempDir()
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("Migrations: %v", err)
	}

	themesDir := t.TempDir()
	themeRoot := filepath.Join(themesDir, "demo")
	if err := os.MkdirAll(filepath.Join(themeRoot, "dist", "server"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(themeRoot, "dist", "server", "entry.mjs"), []byte("export {};"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(themeRoot, "theme.json"), []byte(`{"name":"demo","settings":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("VANBLOG_THEMES_DIR", themesDir)
	t.Setenv("VANBLOG_THEMES_BUILTIN_DIR", t.TempDir())

	usersCol, _ := app.FindCollectionByNameOrId("users")
	adminUser := core.NewRecord(usersCol)
	adminUser.Set("role", "admin")

	put := func(body map[string]any) error {
		raw, _ := json.Marshal(map[string]any{"values": body})
		req := httptest.NewRequest(http.MethodPut, "/api/vanblog/theme-settings/demo", bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		req.SetPathValue("theme", "demo")
		ev := &core.RequestEvent{App: app, Auth: adminUser, Request: req, Response: httptest.NewRecorder()}
		return handleSaveThemeSettings(ev)
	}

	chunk := strings.Repeat("a", 60000)
	if err := put(map[string]any{"k1": chunk, "k2": chunk, "k3": chunk}); err != nil {
		t.Fatalf("first batch (180 KB) should succeed: %v", err)
	}
	if err := put(map[string]any{"k4": chunk, "k5": chunk}); err == nil {
		t.Fatal("second batch pushing merged settings over 256 KiB should fail")
	}

	got, err := storedSettingsValues(app, "demo")
	if err != nil {
		t.Fatalf("storedSettingsValues: %v", err)
	}
	if _, leaked := got["k4"]; leaked {
		t.Fatal("rejected oversized merge must not persist k4")
	}
}
