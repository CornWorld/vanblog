package palette

import (
	"os"
	"path/filepath"
	"testing"
)

func TestExtractPalettePreviewLightAndDark(t *testing.T) {
	dir := t.TempDir()

	lightDir := filepath.Join(dir, "classic")
	if err := os.MkdirAll(lightDir, 0o755); err != nil {
		t.Fatal(err)
	}
	lightCSS := `
/* commented out: --color-bg: #000000; */
:root {
  --color-bg: #f1f5f9;
  --color-surface: #ffffff;
  --color-text: #374151;
  --color-accent: #1772b4;
}
`
	if err := os.WriteFile(filepath.Join(lightDir, "tokens.css"), []byte(lightCSS), 0o644); err != nil {
		t.Fatal(err)
	}

	gotLight := extractPalettePreview(lightDir, "light")
	if gotLight == nil {
		t.Fatal("expected light preview, got nil")
	}
	if gotLight.Bg != "#f1f5f9" || gotLight.Surface != "#ffffff" || gotLight.Text != "#374151" || gotLight.Accent != "#1772b4" {
		t.Fatalf("unexpected light preview: %+v", gotLight)
	}

	darkDir := filepath.Join(dir, "mocha")
	if err := os.MkdirAll(darkDir, 0o755); err != nil {
		t.Fatal(err)
	}
	darkCSS := `
html.dark {
  --color-bg-dark: #1e1e2e;
  --color-surface-dark: rgb(49, 50, 68);
  --color-text-dark: #cdd6f4;
  --color-accent-dark: #89b4fa;
}
`
	if err := os.WriteFile(filepath.Join(darkDir, "tokens.css"), []byte(darkCSS), 0o644); err != nil {
		t.Fatal(err)
	}

	gotDark := extractPalettePreview(darkDir, "dark")
	if gotDark == nil {
		t.Fatal("expected dark preview, got nil")
	}
	if gotDark.Bg != "#1e1e2e" || gotDark.Surface != "rgb(49, 50, 68)" || gotDark.Text != "#cdd6f4" || gotDark.Accent != "#89b4fa" {
		t.Fatalf("unexpected dark preview: %+v", gotDark)
	}
}

func TestExtractPalettePreviewRejectsUnsafeCSSAndMissingFile(t *testing.T) {
	dir := t.TempDir()

	if got := extractPalettePreview(filepath.Join(dir, "missing"), "light"); got != nil {
		t.Fatalf("expected nil for missing tokens.css, got %+v", got)
	}

	badDir := filepath.Join(dir, "unsafe")
	if err := os.MkdirAll(badDir, 0o755); err != nil {
		t.Fatal(err)
	}
	badCSS := `
:root {
  --color-bg: url(javascript:alert(1));
  --color-surface: expression(evil());
  --color-accent: #2563eb;
}
`
	if err := os.WriteFile(filepath.Join(badDir, "tokens.css"), []byte(badCSS), 0o644); err != nil {
		t.Fatal(err)
	}

	got := extractPalettePreview(badDir, "light")
	if got == nil {
		t.Fatal("expected partial preview with valid accent, got nil")
	}
	if got.Bg != "" || got.Surface != "" || got.Accent != "#2563eb" {
		t.Fatalf("unsafe CSS values must be filtered out, got %+v", got)
	}
}

func TestExtractPalettePreviewBuiltinPalettes(t *testing.T) {
	builtinRoot := filepath.Join("..", "..", "..", "hooks", "palettes")
	entries, err := os.ReadDir(builtinRoot)
	if err != nil {
		t.Skipf("builtin palettes dir not accessible: %v", err)
	}
	checked := 0
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		pType := "light"
		if filepath.Ext(entry.Name()) == "" && len(entry.Name()) > 5 && entry.Name()[len(entry.Name())-5:] == "-dark" {
			pType = "dark"
		}
		got := extractPalettePreview(filepath.Join(builtinRoot, entry.Name()), pType)
		if got == nil || got.Bg == "" || got.Surface == "" || got.Accent == "" {
			t.Errorf("builtin palette %q missing preview tokens: %+v", entry.Name(), got)
		}
		checked++
	}
	if checked == 0 {
		t.Fatal("expected at least one builtin palette")
	}
}
