package theme

import (
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"

	"github.com/pocketbase/pocketbase/core"
)

type themePaletteMeta struct {
	RecommendedPalette   string
	PaletteMigrationMode string
}

func readThemePaletteMeta(themeName string) themePaletteMeta {
	dir := ResolveDir(themeName)
	if dir == "" {
		return themePaletteMeta{}
	}
	data, err := os.ReadFile(filepath.Join(dir, "theme.json"))
	if err != nil {
		return themePaletteMeta{}
	}
	var raw struct {
		RecommendedPalette   string `json:"recommendedPalette"`
		PaletteMigrationMode string `json:"paletteMigrationMode"`
	}
	if json.Unmarshal(data, &raw) != nil {
		return themePaletteMeta{}
	}
	return themePaletteMeta{
		RecommendedPalette:   raw.RecommendedPalette,
		PaletteMigrationMode: raw.PaletteMigrationMode,
	}
}

// applyPaletteMigrationOnThemeSwitch enforces site.paletteMigrationMode when
// site.activeTheme changes (see docs/internal/theme-host-design.md §6.2):
//   - "silent": adopt the target theme's recommendedPalette automatically,
//     unless the caller explicitly changed site.palette in the same update.
//   - "keep" / "prompt" (server-side fallback without UI modal): keep the
//     existing palette untouched.
func applyPaletteMigrationOnThemeSwitch(e *core.RecordEvent) error {
	// Read the committed DB row rather than relying solely on Record.Original(),
	// which can be stale if a Go caller reuses a *core.Record across saves.
	prev, err := e.App.FindRecordById(e.Record.Collection().Name, e.Record.Id)
	if err != nil || prev == nil {
		prev = e.Record.Original()
	}
	if prev == nil {
		return e.Next()
	}
	oldTheme := prev.GetString("activeTheme")
	newTheme := e.Record.GetString("activeTheme")
	if newTheme == "" || newTheme == oldTheme {
		return e.Next()
	}

	// Respect explicit palette selection made in the same update request.
	oldPalette := prev.GetString("palette")
	newPalette := e.Record.GetString("palette")
	if newPalette != oldPalette {
		return e.Next()
	}

	meta := readThemePaletteMeta(newTheme)
	mode := e.Record.GetString("paletteMigrationMode")
	if mode == "" {
		mode = meta.PaletteMigrationMode
	}
	if mode != "silent" {
		return e.Next()
	}

	rec := meta.RecommendedPalette
	if rec == "" || !themeNamePattern.MatchString(rec) {
		return e.Next()
	}

	e.Record.Set("palette", rec)
	slog.Info("[theme] palette migrated on theme switch",
		"fromTheme", oldTheme, "toTheme", newTheme,
		"fromPalette", oldPalette, "toPalette", rec)
	return e.Next()
}
