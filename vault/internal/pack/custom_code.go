package pack

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
)

const (
	// CustomCodePackName is the reserved pack name backing the admin
	// "custom code" feature (PUT /api/vanblog/custom-code). It is a normal
	// local pack in every respect — same manifest surface, same
	// /pack-static serving, same discovery on next boot — so the custom CSS
	// box and CLI-installed packs share ONE extension mechanism.
	CustomCodePackName = "site-custom"

	// customCodeMarker brands the directory as admin-managed so the writer
	// can never clobber a hand-installed pack that happens to own the name.
	customCodeMarker = ".vanblog-managed"

	// customCodeStagingDir holds in-flight staged writes and swap backups
	// on the same filesystem as localDir (so os.Rename never hits EXDEV
	// across Docker volume boundaries). DiscoverLocal skips this exact
	// non-symlink directory so a crash mid-write can never wedge startup.
	customCodeStagingDir = ".vanblog-staging"

	// CustomCodeMaxBytes caps each of css/js to keep the pack.json lists and
	// the injected pages bounded. 512 KiB is far beyond any sane snippet.
	CustomCodeMaxBytes = 512 << 10
)

var (
	customCodeMu     sync.Mutex
	customCodeRename = os.Rename
)

// CustomCode is the PUT /api/vanblog/custom-code body.
type CustomCode struct {
	CSS string `json:"css"`
	JS  string `json:"js"`
}

// customPackJSON is the pack.json written for the managed pack. Field set
// stays within the strict allowlist (name/version/title/frontend).
type customPackJSON struct {
	Name     string              `json:"name"`
	Version  string              `json:"version"`
	Title    string              `json:"title"`
	Frontend *customFrontendJSON `json:"frontend"`
}

type customFrontendJSON struct {
	Scope   string   `json:"scope"`
	Styles  []string `json:"styles"`
	Scripts []string `json:"scripts"`
}

// WriteCustomCodePack (re)writes the managed site-custom pack under localDir.
// An empty css/js string removes the corresponding file; both empty removes
// the pack entirely (uninstall). The write is staged inside an ignored
// same-filesystem staging directory, cleaned up on error, and swapped with
// rollback so a write or rename failure never clobbers the previous working
// pack or wedges boot-time DiscoverLocal.
func WriteCustomCodePack(localDir string, code CustomCode) error {
	if localDir == "" {
		return errors.New("local packs dir is empty")
	}

	customCodeMu.Lock()
	defer customCodeMu.Unlock()

	if err := os.MkdirAll(localDir, 0o755); err != nil {
		return fmt.Errorf("create packs dir: %w", err)
	}

	dir := filepath.Join(localDir, CustomCodePackName)
	hasExisting := false
	if info, err := os.Lstat(dir); err == nil {
		if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
			return fmt.Errorf("%q exists and is not a directory", dir)
		}
		if _, err := os.Lstat(filepath.Join(dir, customCodeMarker)); err != nil {
			return fmt.Errorf("pack %q already exists and is not managed by vanblog", CustomCodePackName)
		}
		hasExisting = true
	} else if !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("inspect custom code pack dir: %w", err)
	}

	// Both empty → uninstall.
	if code.CSS == "" && code.JS == "" {
		return os.RemoveAll(dir)
	}

	stagingRoot := filepath.Join(localDir, customCodeStagingDir)
	if info, err := os.Lstat(stagingRoot); err == nil {
		if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
			return fmt.Errorf("staging path %q is not a real directory", stagingRoot)
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("inspect staging dir: %w", err)
	}
	if err := os.MkdirAll(stagingRoot, 0o755); err != nil {
		return fmt.Errorf("create staging dir: %w", err)
	}
	// Best-effort cleanup of empty staging root so normal runs leave localDir spotless.
	defer func() { _ = os.Remove(stagingRoot) }()

	tmp, err := os.MkdirTemp(stagingRoot, CustomCodePackName+"-*")
	if err != nil {
		return fmt.Errorf("stage custom code pack: %w", err)
	}
	keepTmp := false
	defer func() {
		if !keepTmp {
			_ = os.RemoveAll(tmp)
		}
	}()

	write := func(name, content string) error {
		if err := os.MkdirAll(filepath.Join(tmp, "frontend"), 0o755); err != nil {
			return err
		}
		return os.WriteFile(filepath.Join(tmp, "frontend", name), []byte(content), 0o600)
	}
	if err := os.WriteFile(filepath.Join(tmp, customCodeMarker), []byte("managed by PUT /api/vanblog/custom-code\n"), 0o600); err != nil {
		return err
	}
	meta := customPackJSON{
		Name:     CustomCodePackName,
		Version:  "1.0.0",
		Title:    "自定义代码",
		Frontend: &customFrontendJSON{Scope: "public"},
	}
	if code.CSS != "" {
		if err := write("style.css", code.CSS); err != nil {
			return err
		}
		meta.Frontend.Styles = []string{"style.css"}
	}
	if code.JS != "" {
		if err := write("script.js", code.JS); err != nil {
			return err
		}
		meta.Frontend.Scripts = []string{"script.js"}
	}
	data, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(tmp, "pack.json"), append(data, '\n'), 0o600); err != nil {
		return err
	}

	// Safe swap: move old pack into a staging backup before publishing the new
	// tree, and roll back if the publish rename fails.
	if hasExisting {
		backup, err := os.MkdirTemp(stagingRoot, CustomCodePackName+"-backup-*")
		if err != nil {
			return fmt.Errorf("prepare custom code backup slot: %w", err)
		}
		if err := os.Remove(backup); err != nil {
			return fmt.Errorf("prepare custom code backup slot: %w", err)
		}
		if err := customCodeRename(dir, backup); err != nil {
			return fmt.Errorf("backup existing custom code pack: %w", err)
		}
		if err := customCodeRename(tmp, dir); err != nil {
			if rbErr := customCodeRename(backup, dir); rbErr != nil {
				return fmt.Errorf("publish custom code pack: %w (rollback failed: %v)", err, rbErr)
			}
			return fmt.Errorf("publish custom code pack: %w", err)
		}
		keepTmp = true
		_ = os.RemoveAll(backup)
		return nil
	}

	if err := customCodeRename(tmp, dir); err != nil {
		return fmt.Errorf("publish custom code pack: %w", err)
	}
	keepTmp = true
	return nil
}
