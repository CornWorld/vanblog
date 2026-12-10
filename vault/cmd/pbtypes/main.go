// Command pbtypes writes PocketBase's embedded JSVM type declarations to
// pb_data/types.d.ts, so that editors can resolve the globals used by
// pb_hooks/*.pb.js ($app, routerAdd, cronAdd, Record, ...).
//
// PocketBase writes the same file into its data dir on every bootstrap
// (jsvm.Config.TypesDir). That is enough when the server runs from vault/ with
// the default --dir, but not when the data dir is elsewhere (dev container:
// /pb_data is a volume). This command produces the file without a server: it
// bootstraps a throwaway app in a temp dir (data DB and all) and copies out
// the declarations, leaving the real data dir untouched apart from types.d.ts.
//
// Usage (from vault/, or anywhere inside the module):
//
//	go run ./cmd/pbtypes              # writes pb_data/types.d.ts
//	go run ./cmd/pbtypes -out <path>  # writes elsewhere
package main

import (
	"bytes"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"runtime"

	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
)

// typesFileName mirrors jsvm's own (unexported) name for the declarations file.
const typesFileName = "types.d.ts"

func main() {
	out := flag.String("out", defaultOut(), "path of the declarations file to write")
	flag.Parse()

	if err := run(*out); err != nil {
		fmt.Fprintln(os.Stderr, "pbtypes:", err)
		os.Exit(1)
	}
}

// generate bootstraps a throwaway app in dir and returns the JSVM
// declarations that go.mod's PocketBase wrote there.
func generate(dir string) ([]byte, error) {
	// Bootstrap is what makes the plugin write the file (from its
	// OnBootstrap hook), so it has to be a real one. A bare app is not
	// enough: pocketbase.New() binds bootstrap hooks of its own that read
	// the database. Everything lands in dir — data DB, settings, the works.
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: dir})
	// HooksDir / MigrationsDir point at paths that don't exist: jsvm only
	// reads them, and no real hook or migration must be registered here.
	if err := jsvm.Register(app, jsvm.Config{
		HooksDir:      filepath.Join(dir, "pb_hooks"),
		MigrationsDir: filepath.Join(dir, "pb_migrations"),
		TypesDir:      dir,
	}); err != nil {
		return nil, fmt.Errorf("register jsvm: %w", err)
	}
	if err := app.Bootstrap(); err != nil {
		return nil, fmt.Errorf("bootstrap throwaway app: %w", err)
	}
	data, err := os.ReadFile(filepath.Join(dir, typesFileName))
	if err != nil {
		return nil, fmt.Errorf("read generated declarations: %w", err)
	}
	return data, nil
}

// run writes the declarations to out, leaving the file alone when it is
// already current.
func run(out string) error {
	tmp, err := os.MkdirTemp("", "vanblog-pbtypes-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)

	data, err := generate(tmp)
	if err != nil {
		return err
	}
	if existing, err := os.ReadFile(out); err == nil && bytes.Equal(existing, data) {
		fmt.Printf("%s is up to date\n", out)
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(out), 0o755); err != nil {
		return err
	}
	// Same mode PocketBase itself uses for the file.
	if err := os.WriteFile(out, data, 0o644); err != nil { //nolint:gosec // G306: readable declarations; PocketBase writes the same file with 0644
		return err
	}
	fmt.Printf("wrote %s\n", out)
	return nil
}

// defaultOut returns <vault>/pb_data/types.d.ts, located from this file so
// that the command works from any working directory.
func defaultOut() string {
	_, file, _, ok := runtime.Caller(0)
	if !ok || !filepath.IsAbs(file) {
		// -trimpath strips the directory: fall back to the cwd, which is
		// vault/ when the command is run as documented.
		return filepath.Join("pb_data", typesFileName)
	}
	// <vault>/cmd/pbtypes/main.go → <vault>/pb_data/types.d.ts
	return filepath.Join(filepath.Dir(file), "..", "..", "pb_data", typesFileName)
}
