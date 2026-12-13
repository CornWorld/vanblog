package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

const (
	buildTimeout     = 3 * time.Minute
	previewTimeout   = 10 * time.Second
	maxOutputBytes   = 100 * 1024
	astroURLEnv      = "ASTRO_URL"
	defaultAstroURL  = "http://127.0.0.1:4321"
	maxJSONBodyBytes = 64 * 1024
)

type buildRequest struct {
	Theme string `json:"theme"`
	Check bool   `json:"check"`
}

type previewRequest struct {
	Theme string `json:"theme"`
	Path  string `json:"path"`
}

func newPreviewHTTPClient() *http.Client {
	return &http.Client{
		Timeout: previewTimeout,
		// Do not auto-follow redirects so callers see the exact status/Location
		// and a rogue redirect cannot turn preview into an SSRF primitive.
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

func astroBaseURL() string {
	if u := strings.TrimRight(strings.TrimSpace(os.Getenv(astroURLEnv)), "/"); u != "" {
		return u
	}
	return defaultAstroURL
}

func truncateOutput(raw []byte) (string, bool) {
	if len(raw) <= maxOutputBytes {
		return string(raw), false
	}
	return string(raw[:maxOutputBytes]), true
}

func defaultRunThemeBuild(ctx context.Context, themeDir string, check bool) ([]byte, error) {
	run := func(args ...string) ([]byte, error) {
		//nolint:gosec // fixed binary "pnpm" and static subcommands ("check"/"build"); themeDir is validated under themes/<name>
		cmd := exec.CommandContext(ctx, "pnpm", args...)
		cmd.Dir = themeDir
		cmd.Env = append(os.Environ(), "ASTRO_TELEMETRY_DISABLED=1")
		return cmd.CombinedOutput()
	}

	var combined []byte
	if check {
		out, err := run("check")
		combined = append(combined, out...)
		if err != nil {
			return combined, err
		}
	}
	out, err := run("build")
	combined = append(combined, out...)
	return combined, err
}

// normalizePreviewPath validates and normalizes a relative site path for
// previewing under /themes/<name><path>. Rejects scheme/host prefixes,
// backslashes, control characters, and ".." segments.
func normalizePreviewPath(raw string) (string, error) {
	p := strings.TrimSpace(raw)
	if p == "" {
		return "/", nil
	}
	if !strings.HasPrefix(p, "/") || strings.HasPrefix(p, "//") {
		return "", errors.New("path must start with single '/'")
	}
	if strings.ContainsAny(p, "\\\r\n\x00") {
		return "", errors.New("path contains invalid characters")
	}
	parsed, err := url.Parse(p)
	if err != nil || parsed.Scheme != "" || parsed.Host != "" {
		return "", errors.New("path must be relative")
	}
	for _, seg := range strings.Split(parsed.Path, "/") {
		if seg == ".." {
			return "", errors.New("path traversal not allowed")
		}
	}
	return parsed.RequestURI(), nil
}

// build (POST): {"theme": "<name>", "check"?: bool} →
//
//	{ok, theme, durationMs, output, truncated?, error?}
//	Runs `pnpm [check &&] build` inside themes/<name>. Non-overlapping via TryLock (409 on conflict).
func (m *Manager) handleBuild(e *core.RequestEvent) error {
	if !isAdmin(e) {
		return e.ForbiddenError("admin required", "")
	}
	e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, maxJSONBodyBytes)
	var req buildRequest
	if err := json.NewDecoder(e.Request.Body).Decode(&req); err != nil {
		return e.BadRequestError("invalid JSON body", "")
	}
	if req.Theme == "" || !themeNameRe.MatchString(req.Theme) {
		return e.BadRequestError("invalid theme name (must match ^[A-Za-z0-9_-]+$)", "")
	}

	root, err := repoRoot()
	if err != nil {
		return e.JSON(http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
	}
	themeDir := filepath.Join(root, "themes", req.Theme)
	if _, err := os.Stat(filepath.Join(themeDir, "package.json")); err != nil {
		if os.IsNotExist(err) {
			return e.NotFoundError("theme not found", "")
		}
		return e.JSON(http.StatusInternalServerError, map[string]any{"ok": false, "error": "theme lookup failed"})
	}

	if !m.buildMu.TryLock() {
		return e.JSON(http.StatusConflict, map[string]any{
			"ok":    false,
			"error": "another theme build is already in progress",
		})
	}
	defer m.buildMu.Unlock()

	ctx, cancel := context.WithTimeout(e.Request.Context(), buildTimeout)
	defer cancel()

	runner := m.buildRunner
	if runner == nil {
		runner = defaultRunThemeBuild
	}

	started := time.Now()
	rawOut, runErr := runner(ctx, themeDir, req.Check)
	durationMs := time.Since(started).Milliseconds()
	output, truncated := truncateOutput(rawOut)

	resp := map[string]any{
		"ok":         runErr == nil,
		"theme":      req.Theme,
		"durationMs": durationMs,
		"output":     output,
	}
	if truncated {
		resp["truncated"] = true
	}
	if runErr != nil {
		resp["error"] = runErr.Error()
		return e.JSON(http.StatusInternalServerError, resp)
	}
	return e.JSON(http.StatusOK, resp)
}

// preview (POST): {"theme": "<name>", "path"?: "/..."} →
//
//	{ok, theme, path, previewPath, status, contentType, body, truncated?}
//	Fetches live SSR output from the local theme-host/Astro server at /themes/<name><path>.
func (m *Manager) handlePreview(e *core.RequestEvent) error {
	if !isAdmin(e) {
		return e.ForbiddenError("admin required", "")
	}
	e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, maxJSONBodyBytes)
	var req previewRequest
	if err := json.NewDecoder(e.Request.Body).Decode(&req); err != nil {
		return e.BadRequestError("invalid JSON body", "")
	}
	if req.Theme == "" || !themeNameRe.MatchString(req.Theme) {
		return e.BadRequestError("invalid theme name (must match ^[A-Za-z0-9_-]+$)", "")
	}
	normPath, err := normalizePreviewPath(req.Path)
	if err != nil {
		return e.BadRequestError("invalid preview path: "+err.Error(), "")
	}

	root, err := repoRoot()
	if err != nil {
		return e.JSON(http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
	}
	themeDir := filepath.Join(root, "themes", req.Theme)
	if _, err := os.Stat(filepath.Join(themeDir, "theme.json")); err != nil {
		if os.IsNotExist(err) {
			return e.NotFoundError("theme not found", "")
		}
		return e.JSON(http.StatusInternalServerError, map[string]any{"ok": false, "error": "theme lookup failed"})
	}

	previewPath := "/themes/" + req.Theme + normPath
	targetURL := astroBaseURL() + previewPath

	ctx, cancel := context.WithTimeout(e.Request.Context(), previewTimeout)
	defer cancel()

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return e.JSON(http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
	}
	client := m.httpClient
	if client == nil {
		client = newPreviewHTTPClient()
	}

	httpResp, err := client.Do(httpReq)
	if err != nil {
		return e.JSON(http.StatusBadGateway, map[string]any{
			"ok":          false,
			"theme":       req.Theme,
			"path":        normPath,
			"previewPath": previewPath,
			"error":       "preview server unreachable: " + err.Error(),
		})
	}
	defer httpResp.Body.Close()

	rawBody, err := io.ReadAll(io.LimitReader(httpResp.Body, maxOutputBytes+1))
	if err != nil {
		return e.JSON(http.StatusBadGateway, map[string]any{
			"ok":          false,
			"theme":       req.Theme,
			"path":        normPath,
			"previewPath": previewPath,
			"error":       "failed to read preview response: " + err.Error(),
		})
	}
	body, truncated := truncateOutput(rawBody)

	resp := map[string]any{
		"ok":          true,
		"theme":       req.Theme,
		"path":        normPath,
		"previewPath": previewPath,
		"status":      httpResp.StatusCode,
		"contentType": httpResp.Header.Get("Content-Type"),
		"body":        body,
	}
	if truncated {
		resp["truncated"] = true
	}
	return e.JSON(http.StatusOK, resp)
}
