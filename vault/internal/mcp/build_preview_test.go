package mcp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

func setupMCPTestTheme(t *testing.T) (string, *core.Record) {
	t.Helper()
	root := t.TempDir()
	themeDir := filepath.Join(root, "themes", "demo")
	if err := os.MkdirAll(themeDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(themeDir, "package.json"), []byte(`{"name":"demo"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(themeDir, "theme.json"), []byte(`{"name":"demo"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv(rootEnv, root)

	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Cleanup)

	col := core.NewBaseCollection("users_mcp_test")
	col.Fields.Add(&core.TextField{Name: "role"})
	if err := app.Save(col); err != nil {
		t.Fatal(err)
	}
	adminRec := core.NewRecord(col)
	adminRec.Set("role", "admin")
	if err := app.Save(adminRec); err != nil {
		t.Fatal(err)
	}
	return root, adminRec
}

func makeEvent(method, target string, body any, auth *core.Record) (*core.RequestEvent, *httptest.ResponseRecorder) {
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, target, &buf)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	e := &core.RequestEvent{
		Auth: auth,
	}
	e.Request = req
	e.Response = rec
	return e, rec
}

func TestNormalizePreviewPath(t *testing.T) {
	valid := map[string]string{
		"":              "/",
		"   ":           "/",
		"/":             "/",
		"/about":        "/about",
		"/post/hello?a=1": "/post/hello?a=1",
	}
	for in, want := range valid {
		got, err := normalizePreviewPath(in)
		if err != nil {
			t.Errorf("normalizePreviewPath(%q) unexpected err: %v", in, err)
		}
		if got != want {
			t.Errorf("normalizePreviewPath(%q) = %q, want %q", in, got, want)
		}
	}

	invalid := []string{
		"about",
		"//evil.com/x",
		"http://evil.com/",
		"/../etc/passwd",
		"/post/../../secret",
		"/a\\b",
		"/a\nb",
	}
	for _, in := range invalid {
		if got, err := normalizePreviewPath(in); err == nil {
			t.Errorf("normalizePreviewPath(%q) = %q, want error", in, got)
		}
	}
}

func TestHandleBuild(t *testing.T) {
	root, adminRec := setupMCPTestTheme(t)

	// Non-admin → 403
	m := &Manager{}
	e, _ := makeEvent(http.MethodPost, "/api/vanblog/mcp/build", map[string]any{"theme": "demo"}, nil)
	if err := m.handleBuild(e); err == nil {
		t.Fatal("expected 403 error for nil auth")
	}

	// Invalid theme name → 400
	e, _ = makeEvent(http.MethodPost, "/api/vanblog/mcp/build", map[string]any{"theme": "../bad"}, adminRec)
	if err := m.handleBuild(e); err == nil {
		t.Fatal("expected 400 error for invalid theme name")
	}

	// Missing theme → 404
	e, _ = makeEvent(http.MethodPost, "/api/vanblog/mcp/build", map[string]any{"theme": "missing"}, adminRec)
	if err := m.handleBuild(e); err == nil {
		t.Fatal("expected 404 error for missing theme")
	}

	// Success with check=true
	var gotDir string
	var gotCheck bool
	m.buildRunner = func(_ context.Context, themeDir string, check bool) ([]byte, error) {
		gotDir = themeDir
		gotCheck = check
		return []byte("built ok"), nil
	}
	e, rec := makeEvent(http.MethodPost, "/api/vanblog/mcp/build", map[string]any{"theme": "demo", "check": true}, adminRec)
	if err := m.handleBuild(e); err != nil {
		t.Fatalf("handleBuild success returned err: %v", err)
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	wantDir := filepath.Join(root, "themes", "demo")
	if gotDir != wantDir || !gotCheck {
		t.Fatalf("runner args = (%q, %v), want (%q, true)", gotDir, gotCheck, wantDir)
	}
	var resp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp["ok"] != true || resp["output"] != "built ok" {
		t.Fatalf("unexpected resp: %#v", resp)
	}

	// Build failure → 500 with output & error
	m.buildRunner = func(_ context.Context, _ string, _ bool) ([]byte, error) {
		return []byte("compile error"), errors.New("exit status 1")
	}
	e, rec = makeEvent(http.MethodPost, "/api/vanblog/mcp/build", map[string]any{"theme": "demo"}, adminRec)
	if err := m.handleBuild(e); err != nil {
		t.Fatalf("handleBuild failure returned err: %v", err)
	}
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}

	// Concurrent build → 409
	m.buildMu.Lock()
	e, rec = makeEvent(http.MethodPost, "/api/vanblog/mcp/build", map[string]any{"theme": "demo"}, adminRec)
	err := m.handleBuild(e)
	m.buildMu.Unlock()
	if err != nil {
		t.Fatalf("handleBuild conflict returned err: %v", err)
	}
	if rec.Code != http.StatusConflict {
		t.Fatalf("status = %d, want 409", rec.Code)
	}
}

func TestHandlePreview(t *testing.T) {
	_, adminRec := setupMCPTestTheme(t)

	// Stub Astro / theme-host via custom RoundTripper (no loopback socket needed in sandbox).
	var gotURL string
	m := &Manager{
		httpClient: &http.Client{
			Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
				gotURL = req.URL.String()
				rec := httptest.NewRecorder()
				rec.Header().Set("Content-Type", "text/html; charset=utf-8")
				rec.WriteHeader(http.StatusOK)
				_, _ = rec.WriteString("<html><body>demo preview</body></html>")
				return rec.Result(), nil
			}),
		},
	}
	t.Setenv(astroURLEnv, "http://astro.local:4321")

	e, rec := makeEvent(http.MethodPost, "/api/vanblog/mcp/preview", map[string]any{
		"theme": "demo",
		"path":  "/post/hello",
	}, adminRec)
	if err := m.handlePreview(e); err != nil {
		t.Fatalf("handlePreview returned err: %v", err)
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if gotURL != "http://astro.local:4321/themes/demo/post/hello" {
		t.Fatalf("fetched URL = %q", gotURL)
	}
	var resp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp["ok"] != true || resp["previewPath"] != "/themes/demo/post/hello" || !strings.Contains(resp["body"].(string), "demo preview") {
		t.Fatalf("unexpected preview resp: %#v", resp)
	}

	// Upstream unreachable → 502
	m.httpClient = &http.Client{
		Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return nil, errors.New("connection refused")
		}),
	}
	e, rec = makeEvent(http.MethodPost, "/api/vanblog/mcp/preview", map[string]any{"theme": "demo"}, adminRec)
	if err := m.handlePreview(e); err != nil {
		t.Fatalf("handlePreview 502 returned err: %v", err)
	}
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, want 502", rec.Code)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}
