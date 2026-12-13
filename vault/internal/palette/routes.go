package palette

import (
	"cmp"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/pocketbase/pocketbase/core"

	"github.com/cornworld/vanblog/internal/theme"
)

var (
	cssCommentRe = regexp.MustCompile(`(?s)/\*.*?\*/`)
	cssTokenRe   = regexp.MustCompile(`--color-(bg|surface|text|accent)(-dark)?\s*:\s*([^;}\n]+)`)
	safeColorRe  = regexp.MustCompile(`^(?:#[0-9a-fA-F]{3,8}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\))$`)
)

type palettePreview struct {
	Bg      string `json:"bg,omitempty"`
	Surface string `json:"surface,omitempty"`
	Text    string `json:"text,omitempty"`
	Accent  string `json:"accent,omitempty"`
}

// extractPalettePreview reads bg/surface/text/accent color tokens from a
// palette's tokens.css so client pickers can render live color swatches.
func extractPalettePreview(paletteDir, paletteType string) *palettePreview {
	data, err := os.ReadFile(filepath.Join(paletteDir, "tokens.css"))
	if err != nil {
		return nil
	}
	cleaned := cssCommentRe.ReplaceAllString(string(data), "")
	light := map[string]string{}
	dark := map[string]string{}
	for _, m := range cssTokenRe.FindAllStringSubmatch(cleaned, -1) {
		key := m[1]
		isDark := m[2] == "-dark"
		val := strings.TrimSpace(m[3])
		if !safeColorRe.MatchString(val) {
			continue
		}
		if isDark {
			dark[key] = val
		} else {
			light[key] = val
		}
	}
	pick := func(key string) string {
		if paletteType == "dark" {
			if v := dark[key]; v != "" {
				return v
			}
			return light[key]
		}
		if v := light[key]; v != "" {
			return v
		}
		return dark[key]
	}
	p := &palettePreview{
		Bg:      pick("bg"),
		Surface: pick("surface"),
		Text:    pick("text"),
		Accent:  pick("accent"),
	}
	if p.Bg == "" && p.Surface == "" && p.Text == "" && p.Accent == "" {
		return nil
	}
	return p
}

// New registers palette-related routes on the PB server.
func New(app core.App) {
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		se.Router.GET("/api/palettes", servePalettes)
		se.Router.GET("/api/palette.css", servePaletteCSS(app))
		return se.Next()
	})
}

func servePalettes(e *core.RequestEvent) error {
	root := os.Getenv("VANBLOG_PALETTES_DIR")
	if root == "" {
		root = "/build/hooks/palettes"
	}

	entries, err := os.ReadDir(root)
	if err != nil {
		return e.JSON(http.StatusOK, map[string]any{"palettes": []any{}})
	}

	type paletteMeta struct {
		Name        string          `json:"name"`
		Label       string          `json:"label,omitempty"`
		Version     string          `json:"version,omitempty"`
		Type        string          `json:"type,omitempty"` // "dark" | "light" (atomic palette light/dark category)
		Description string          `json:"description,omitempty"`
		Preview     *palettePreview `json:"preview,omitempty"`
	}

	var palettes []paletteMeta
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		paletteDir := filepath.Join(root, entry.Name())
		meta := paletteMeta{Name: entry.Name()}
		jsonPath := filepath.Join(paletteDir, "palette.json")
		if data, err := os.ReadFile(jsonPath); err == nil {
			var raw map[string]any
			if json.Unmarshal(data, &raw) == nil {
				if v, ok := raw["label"].(string); ok {
					meta.Label = v
				}
				if v, ok := raw["version"].(string); ok {
					meta.Version = v
				}
				if v, ok := raw["type"].(string); ok {
					meta.Type = v
				}
				if v, ok := raw["description"].(string); ok {
					meta.Description = v
				}
			}
		}
		meta.Preview = extractPalettePreview(paletteDir, meta.Type)
		palettes = append(palettes, meta)
	}

	slices.SortFunc(palettes, func(a, b paletteMeta) int { return cmp.Compare(a.Name, b.Name) })

	return e.JSON(http.StatusOK, map[string]any{"palettes": palettes})
}

func servePaletteCSS(app core.App) func(*core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		// User-level override via ?name= (persisted in localStorage by the SDK);
		// otherwise fall back to the site.palette, then to the active theme's
		// recommendedPalette from its theme.json.
		paletteName := e.Request.URL.Query().Get("name")
		if paletteName == "" {
			records, err := app.FindRecordsByFilter("site", "1=1", "", 1, 0)
			if err != nil || len(records) == 0 {
				return e.String(http.StatusOK, "/* no site config */")
			}
			rec := records[0]
			paletteName = rec.GetString("palette")
			if paletteName == "" {
				paletteName = readRecommendedPalette(rec.GetString("activeTheme"))
			}
		}
		if paletteName == "" {
			return e.String(http.StatusOK, "/* no palette configured */")
		}

		root := os.Getenv("VANBLOG_PALETTES_DIR")
		if root == "" {
			root = "/build/hooks/palettes"
		}
		paletteDir := filepath.Join(root, paletteName)

		// Concatenate tokens.css + typography.css + components.css
		var result []byte
		for _, name := range []string{"tokens.css", "typography.css", "components.css"} {
			data, err := os.ReadFile(filepath.Join(paletteDir, name))
			if err != nil {
				continue // skip missing files
			}
			result = append(result, data...)
			result = append(result, '\n')
		}
		return e.Blob(http.StatusOK, "text/css; charset=utf-8", result)
	}
}

// readRecommendedPalette returns the active theme's recommendedPalette from its
// theme.json, resolved through the merged builtin+user view (user wins).
// Empty on any error.
func readRecommendedPalette(activeTheme string) string {
	if activeTheme == "" {
		return ""
	}
	themeDir := theme.ResolveDir(activeTheme)
	if themeDir == "" {
		return ""
	}
	data, err := os.ReadFile(filepath.Join(themeDir, "theme.json"))
	if err != nil {
		return ""
	}
	var raw map[string]any
	if json.Unmarshal(data, &raw) != nil {
		return ""
	}
	if v, ok := raw["recommendedPalette"].(string); ok {
		return v
	}
	return ""
}
