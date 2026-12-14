package theme

import (
	"os"
	"path/filepath"
	"testing"

	_ "github.com/cornworld/vanblog/pb_migrations"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
)

func setupThemeMigrationApp(t *testing.T) (core.App, *core.Record) {
	t.Helper()
	tmpDir := t.TempDir()
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("RunAppMigrations: %v", err)
	}
	New(app)

	col, err := app.FindCollectionByNameOrId("site")
	if err != nil {
		t.Fatalf("find site collection: %v", err)
	}
	siteRec, err := app.FindFirstRecordByFilter("site", "")
	if err != nil {
		siteRec = core.NewRecord(col)
		siteRec.Set("siteName", "Test")
		siteRec.Set("activeTheme", "base")
		siteRec.Set("palette", "default")
		siteRec.Set("paletteMigrationMode", "keep")
		if err := app.Save(siteRec); err != nil {
			t.Fatalf("seed site: %v", err)
		}
	}
	return app, siteRec
}

func writeRunnableThemeJSON(t *testing.T, root, name, jsonContent string) {
	t.Helper()
	dir := filepath.Join(root, name)
	if err := os.MkdirAll(filepath.Join(dir, "dist", "server"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "theme.json"), []byte(jsonContent), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "dist", "server", "entry.mjs"), []byte("export const handler = async () => {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestPaletteMigrationOnThemeSwitch(t *testing.T) {
	themesDir := t.TempDir()
	t.Setenv("VANBLOG_THEMES_BUILTIN_DIR", themesDir)
	t.Setenv("VANBLOG_THEMES_DIR", t.TempDir())

	writeRunnableThemeJSON(t, themesDir, "base", `{"name":"base","recommendedPalette":"default","paletteMigrationMode":"keep"}`)
	writeRunnableThemeJSON(t, themesDir, "vanblog", `{"name":"vanblog","recommendedPalette":"vanblog-classic","paletteMigrationMode":"keep"}`)
	writeRunnableThemeJSON(t, themesDir, "editorial", `{"name":"editorial","recommendedPalette":"midnight","paletteMigrationMode":"silent"}`)
	writeRunnableThemeJSON(t, themesDir, "badpal", `{"name":"badpal","recommendedPalette":"../evil","paletteMigrationMode":"silent"}`)

	app, siteRec := setupThemeMigrationApp(t)

	// 1) mode=keep: switching theme preserves existing palette
	siteRec.Set("activeTheme", "base")
	siteRec.Set("palette", "catppuccin")
	siteRec.Set("paletteMigrationMode", "keep")
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("seed keep state: %v", err)
	}
	siteRec.Set("activeTheme", "vanblog")
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("switch under keep: %v", err)
	}
	if got := siteRec.GetString("palette"); got != "catppuccin" {
		t.Errorf("keep mode: palette = %q, want catppuccin", got)
	}

	// 2) mode=silent: switching theme adopts target theme's recommendedPalette
	siteRec.Set("paletteMigrationMode", "silent")
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("set silent mode: %v", err)
	}
	// Saving without theme change must not alter palette
	if got := siteRec.GetString("palette"); got != "catppuccin" {
		t.Errorf("unchanged theme under silent: palette = %q, want catppuccin", got)
	}
	siteRec.Set("activeTheme", "editorial")
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("switch to editorial under silent: %v", err)
	}
	if got := siteRec.GetString("palette"); got != "midnight" {
		t.Errorf("silent mode switch: palette = %q, want midnight", got)
	}

	// 3) mode=silent + explicit palette in same update: caller's choice wins
	siteRec.Set("activeTheme", "vanblog")
	siteRec.Set("palette", "catppuccin-dark")
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("switch with explicit palette: %v", err)
	}
	if got := siteRec.GetString("palette"); got != "catppuccin-dark" {
		t.Errorf("explicit palette alongside theme switch: palette = %q, want catppuccin-dark", got)
	}

	// 4) mode=prompt: server-side fail-safe keeps current palette
	siteRec.Set("paletteMigrationMode", "prompt")
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("set prompt mode: %v", err)
	}
	siteRec.Set("activeTheme", "base")
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("switch under prompt: %v", err)
	}
	if got := siteRec.GetString("palette"); got != "catppuccin-dark" {
		t.Errorf("prompt mode: palette = %q, want catppuccin-dark", got)
	}

	// 5) empty site.paletteMigrationMode falls back to target theme.json mode
	siteRec.Set("paletteMigrationMode", "")
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("clear mode: %v", err)
	}
	siteRec.Set("activeTheme", "editorial")
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("switch with theme fallback mode: %v", err)
	}
	if got := siteRec.GetString("palette"); got != "midnight" {
		t.Errorf("theme.json silent fallback: palette = %q, want midnight", got)
	}

	// 6) invalid recommendedPalette (path traversal) is ignored safely
	siteRec.Set("paletteMigrationMode", "silent")
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("restore silent: %v", err)
	}
	siteRec.Set("activeTheme", "badpal")
	if err := app.Save(siteRec); err != nil {
		t.Fatalf("switch to badpal: %v", err)
	}
	if got := siteRec.GetString("palette"); got != "midnight" {
		t.Errorf("invalid recommendedPalette must be ignored: palette = %q, want midnight", got)
	}
}
