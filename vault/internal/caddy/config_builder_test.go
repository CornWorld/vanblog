package caddy

// Tests for config_builder.go (BuildOpts / BuildBootstrapConfig / BuildFullConfig).
//
// These replaced the old TestRender* tests that asserted on Caddyfile text (pre-JSON migration).
// The new assertions verify the JSON structure produced by BuildBootstrapConfig
// and BuildFullConfig, including the zero-trust security invariant that
// admin.origins must never contain "*".

import (
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/CornWorld/caddyadmin"
)

func TestBuildOptsDefaults(t *testing.T) {
	// Empty opts → prod defaults.
	o := BuildOpts{}
	o.Defaults()
	if o.Variant != "prod" {
		t.Errorf("default Variant: want prod, got %q", o.Variant)
	}
	if o.AstroTarget != "127.0.0.1:4321" {
		t.Errorf("default AstroTarget: want 127.0.0.1:4321, got %q", o.AstroTarget)
	}
	// Caddy uses uppercase zapcore levels (WARN / INFO / DEBUG / ERROR / PANIC).
	if o.LogLevel != "WARN" {
		t.Errorf("default prod LogLevel: want WARN, got %q", o.LogLevel)
	}

	// Dev variant flips LogLevel.
	o = BuildOpts{Variant: "dev"}
	o.Defaults()
	if o.LogLevel != "INFO" {
		t.Errorf("default dev LogLevel: want INFO, got %q", o.LogLevel)
	}

	// Explicit values are preserved (and normalized to uppercase so Caddy
	// accepts them).
	o = BuildOpts{Variant: "dev", AstroTarget: "10.0.0.5:4321", LogLevel: "error"}
	o.Defaults()
	if o.AstroTarget != "10.0.0.5:4321" {
		t.Errorf("explicit AstroTarget clobbered: got %q", o.AstroTarget)
	}
	if o.LogLevel != "ERROR" {
		t.Errorf("explicit LogLevel not uppercased: want ERROR, got %q", o.LogLevel)
	}

	// Lowercase input must be normalized to uppercase (backward compat for
	// env vars / older site records).
	o = BuildOpts{LogLevel: "debug"}
	o.Defaults()
	if o.LogLevel != "DEBUG" {
		t.Errorf("lowercase LogLevel not uppercased: want DEBUG, got %q", o.LogLevel)
	}
}

func TestBuildBootstrapConfig(t *testing.T) {
	cfg := BuildBootstrapConfig(BuildOpts{
		Email:    "test@example.com",
		LogLevel: "debug",
	})

	data, err := json.Marshal(&cfg)
	if err != nil {
		t.Fatalf("marshal bootstrap config: %v", err)
	}
	jsonStr := string(data)
	t.Logf("bootstrap config:\n%s", jsonStr)

	mustContain := []string{
		// json.Marshal produces compact output (no spaces after : or ,).
		// These substrings are robust to any future re-formatting.
		`"listen":"127.0.0.1:2019"`,
		`"origins":["127.0.0.1:2019"]`,
		`"root":"/data/caddy"`,
		`"permission":{"module":"http","endpoint":"http://127.0.0.1:8090/api/hooks/caddy/ask"}`,
		`"status_code":503`,
		`"Retry-After"`,
		`"module":"acme"`,
		`"email":"test@example.com"`,
		// LogEntry: writer MUST be an object (Caddy canonical form), and the
		// level must be uppercase (zapcore). A string writer like
		// "writer":"file ..." would be rejected by Caddy.
		`"writer":{"output":"file","filename":"/var/log/caddy.log"}`,
		`"level":"DEBUG"`,
	}
	for _, s := range mustContain {
		if !strings.Contains(jsonStr, s) {
			t.Errorf("bootstrap config missing %q", s)
		}
	}

	// Negative assertion: ensure we didn't regress to the old pre-Phase-4
	// string-form writer ("writer":"file /var/log/caddy.log" as a single
	// string). The new object form has "writer":{"output":"file",...} which
	// does NOT contain the literal "writer\":\"file " (with a space, as the
	// old string form produced).
	if strings.Contains(jsonStr, `"writer":"file `) {
		t.Errorf("bootstrap config: regression — writer is a string, expected object")
	}
	// Old LogEntry had a bare top-level "output" key (sibling of "writer");
	// the new struct does not marshal one. Assert it's gone.
	if strings.Contains(jsonStr, `"output":"file /var/log/caddy.log"`) {
		t.Errorf("bootstrap config: regression — bare top-level output key present")
	}

	// SECURITY: zero-trust admin API. The wildcard origin would expose the
	// admin endpoint to the network — a remote takeover vector.
	if strings.Contains(jsonStr, `"origins":["*"]`) || strings.Contains(jsonStr, `"origins": ["*"]`) {
		t.Fatal("SECURITY: bootstrap config contains admin.origins [\"*\"] — admin API would be exposed to the network")
	}

	// Round-trip: verify the 503 route is present on srv_https (:443).
	var back caddyadmin.Config
	if err := json.Unmarshal(data, &back); err != nil {
		t.Fatalf("round-trip unmarshal: %v", err)
	}
	srvHTTPS := back.Apps.HTTP.Servers["srv_https"]
	if srvHTTPS == nil || len(srvHTTPS.Listen) != 1 || srvHTTPS.Listen[0] != ":443" {
		t.Fatalf("srv_https (:443) missing or wrong: %+v", srvHTTPS)
	}
	if len(srvHTTPS.Routes) != 1 {
		t.Fatalf("bootstrap srv_https should have exactly 1 route (503 maintenance), got %d", len(srvHTTPS.Routes))
	}
	r := srvHTTPS.Routes[0]
	if r.ID != maintenanceRouteID {
		t.Errorf("maintenance route ID: want %q, got %q", maintenanceRouteID, r.ID)
	}
	if len(r.Handle) != 1 || r.Handle[0].StatusCode != 503 {
		t.Errorf("maintenance route should return 503, got %+v", r.Handle)
	}
}

func TestBuildBootstrapConfigServers(t *testing.T) {
	cfg := BuildBootstrapConfig(BuildOpts{Email: "x@y.z"})

	servers := cfg.Apps.HTTP.Servers
	// All three named servers must be present. Server names match
	// docker/bootstrap.json (srv_https / srv_http / srv_mgmt) so that
	// GetTLSStatus can probe the live config by the same key regardless of
	// whether Caddy is running the static bootstrap JSON or a Go-generated
	// config.
	for _, name := range []string{"srv_https", "srv_http", "srv_mgmt"} {
		if servers[name] == nil {
			t.Errorf("bootstrap config missing server %q", name)
		}
	}
	if servers["srv_https"].Listen[0] != ":443" {
		t.Errorf("srv_https listen: want :443, got %v", servers["srv_https"].Listen)
	}
	if servers["srv_http"].Listen[0] != ":80" {
		t.Errorf("srv_http listen: want :80, got %v", servers["srv_http"].Listen)
	}
	if servers["srv_mgmt"].Listen[0] != ":8080" {
		t.Errorf("srv_mgmt listen: want :8080, got %v", servers["srv_mgmt"].Listen)
	}

	// srv_http (:80) must redirect to HTTPS (301 + Location).
	httpRoutes := servers["srv_http"].Routes
	if len(httpRoutes) != 1 || httpRoutes[0].Handle[0].StatusCode != 301 {
		t.Fatalf("srv_http should have a single 301 redirect route, got %+v", httpRoutes)
	}
	loc := httpRoutes[0].Handle[0].Headers.Response.Set["Location"]
	if len(loc) != 1 || !strings.Contains(loc[0], "https://{host}{uri}") {
		t.Errorf("srv_http redirect Location mismatch: %v", loc)
	}

	// srv_mgmt (:8080) proxies /api/* and /_/* to pb, pack-static to pb,
	// fallback to Astro.
	mgmt := servers["srv_mgmt"].Routes
	if len(mgmt) != 5 {
		t.Fatalf("srv_mgmt should have 5 routes, got %d", len(mgmt))
	}
	// srv_mgmt[0] = files (headers CSP/nosniff → pb), [1] = [headers(JSON → no-store), reverse_proxy → pb]
	if mgmt[0].Handle[1].Upstreams[0].Dial != "127.0.0.1:8090" {
		t.Errorf("srv_mgmt[0] should dial pb, got %s", mgmt[0].Handle[1].Upstreams[0].Dial)
	}
	if mgmt[1].Handle[1].Upstreams[0].Dial != "127.0.0.1:8090" {
		t.Errorf("srv_mgmt[1] should dial pb, got %s", mgmt[1].Handle[1].Upstreams[0].Dial)
	}
	if mgmt[3].Handle[0].Upstreams[0].Dial != "127.0.0.1:8090" {
		t.Errorf("srv_mgmt[3] (pack-static) should dial pb, got %s", mgmt[3].Handle[0].Upstreams[0].Dial)
	}
	if mgmt[4].Handle[0].Upstreams[0].Dial != "127.0.0.1:4321" {
		t.Errorf("srv_mgmt fallback should dial Astro, got %s", mgmt[4].Handle[0].Upstreams[0].Dial)
	}
}

func TestBuildFullConfig(t *testing.T) {
	// Static dirs present so buildStaticRoutes emits the file_server routes.
	admin := t.TempDir()
	if err := os.MkdirAll(filepath.Join(admin, "client"), 0o755); err != nil {
		t.Fatal(err)
	}
	themes := t.TempDir()
	if err := os.MkdirAll(filepath.Join(themes, "base", "dist", "client"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(themes, "base", "dist", "server"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(themes, "base", "dist", "server", "entry.mjs"), []byte("export default {};"), 0o644); err != nil {
		t.Fatal(err)
	}

	userRules := []UserRule{{
		ID:   "test-proxy",
		Type: "proxy",
		From: "/my/*",
		To:   "http://127.0.0.1:3000",
	}}

	cfg, err := BuildFullConfig(BuildOpts{Email: "x@y.z", AdminDistDir: admin, ThemesDir: themes}, userRules)
	if err != nil {
		t.Fatalf("BuildFullConfig: %v", err)
	}

	// CORN-17 #36: custom allowlisted domain must succeed through BuildFullConfig (both HTTPS & HTTPOnly).
	allowlistedRule := []UserRule{{
		ID:   "ext-proxy",
		Type: "proxy",
		From: "/docs-proxy/*",
		To:   "https://example.com",
	}}
	if _, err := BuildFullConfig(BuildOpts{RoutingAllowlist: []string{"example.com"}}, allowlistedRule); err != nil {
		t.Fatalf("BuildFullConfig(HTTPS) rejected allowlisted domain: %v", err)
	}
	if _, err := BuildFullConfig(BuildOpts{HTTPOnly: true, RoutingAllowlist: []string{"example.com"}}, allowlistedRule); err != nil {
		t.Fatalf("BuildFullConfig(HTTPOnly) rejected allowlisted domain: %v", err)
	}

	srvHTTPS := cfg.Apps.HTTP.Servers["srv_https"].Routes
	t.Logf("srv_https routes (%d):", len(srvHTTPS))
	for i, r := range srvHTTPS {
		t.Logf("  [%d] id=%s match=%v handler=%s", i, r.ID, matchPaths(r), handlerName(r))
	}

	// Expected order:
	//   [0] vanblog-system-files              /api/files/*         → pb (CSP sandbox)
	//   [1] vanblog-system-api                  /api/*               → pb (8090)
	//   [2] vanblog-system-pb-admin             /_/*                 → pb (8090)
	//   [3] vanblog-static-admin-astro          /_astro/*            → file_server (admin client)
	//   [4] vanblog-static-admin-emoji          /emoji-data.json     → file_server (admin client)
	//   [5] vanblog-static-admin-robots         /robots.txt          → file_server (admin client)
	//   [6] vanblog-static-theme-base-astro     /themes/base/_astro/*→ file_server
	//   [7] vanblog-theme-base-ssr             /themes/base/*       → reverse_proxy (astro)
	//   [8] vanblog-system-pack-static          /pack-static/*       → pb (live pack assets)
	//   [9] test-proxy                          /my/*                → user upstream (3000)
	//   [10] vanblog-system-fallback             (catch-all)          → Astro (4321)
	if len(srvHTTPS) != 11 {
		t.Fatalf("expected 11 routes on srv_https, got %d", len(srvHTTPS))
	}

	// 0. Files: [headers(CSP sandbox + nosniff), reverse_proxy → pb].
	if srvHTTPS[0].ID != systemFilesRouteID || srvHTTPS[0].Handle[1].Upstreams[0].Dial != "127.0.0.1:8090" {
		t.Errorf("[0] system files mismatch: %+v", srvHTTPS[0])
	}
	if matchPaths(srvHTTPS[0])[0] != "/api/files/*" {
		t.Errorf("[0] path mismatch: %v", matchPaths(srvHTTPS[0]))
	}

	// 1. System API: [headers(JSON → no-store), reverse_proxy → pb].
	if srvHTTPS[1].ID != systemAPIRouteID || srvHTTPS[1].Handle[1].Upstreams[0].Dial != "127.0.0.1:8090" {
		t.Errorf("[1] system api mismatch: %+v", srvHTTPS[1])
	}
	if matchPaths(srvHTTPS[1])[0] != "/api/*" {
		t.Errorf("[1] path mismatch: %v", matchPaths(srvHTTPS[1]))
	}
	// 根 feed/sitemap 别名与 /api/* 同路由反代 pb(vendor RssButton/AuthorCard
	// 的 /feed.xml 契约;pb 侧 internal/feed 注册同名路由)。
	got := matchPaths(srvHTTPS[1])
	for _, want := range feedRootPaths {
		if !slices.Contains(got, want) {
			t.Errorf("[1] missing feed alias %q in %v", want, got)
		}
	}

	// 2. System pb admin.
	if srvHTTPS[2].ID != systemAdminRouteID || srvHTTPS[2].Handle[0].Upstreams[0].Dial != "127.0.0.1:8090" {
		t.Errorf("[2] system pb-admin mismatch: %+v", srvHTTPS[2])
	}
	if matchPaths(srvHTTPS[2])[0] != "/_/*" {
		t.Errorf("[2] path mismatch: %v", matchPaths(srvHTTPS[2]))
	}

	// 4-8. System static file_server routes (admin first, then theme, with the
	// content-hashed _astro route before the broad stable-file route).
	for i, tc := range []struct{ id, path string }{
		{"vanblog-static-admin-astro", "/_astro/*"},
		{"vanblog-static-admin-emoji", "/emoji-data.json"},
		{"vanblog-static-admin-robots", "/robots.txt"},
		{"vanblog-static-theme-base-astro", "/themes/base/_astro/*"},
		{"vanblog-theme-base-ssr", "/themes/base/*"},
	} {
		idx := 3 + i
		if srvHTTPS[idx].ID != tc.id {
			t.Errorf("[%d] expected %q, got %q", idx, tc.id, srvHTTPS[idx].ID)
		}
		if matchPaths(srvHTTPS[idx])[0] != tc.path {
			t.Errorf("[%d] path mismatch: expected %s, got %v", idx, tc.path, matchPaths(srvHTTPS[idx]))
		}
	}

	// 7. Theme SSR proxy — the broad theme route must reach astro, not the
	// file_server (file_server 404'd SSR pages and theme API endpoints).
	if srvHTTPS[7].Handle[0].Handler != "reverse_proxy" || srvHTTPS[7].Handle[0].Upstreams[0].Dial != "127.0.0.1:4321" {
		t.Errorf("[7] theme ssr proxy mismatch: %+v", srvHTTPS[7])
	}

	// 8. Pack static assets → pb (live pack dirs, ETag revalidation).
	if srvHTTPS[8].ID != "vanblog-system-pack-static" || matchPaths(srvHTTPS[8])[0] != "/pack-static/*" {
		t.Errorf("[8] pack static mismatch: %+v", srvHTTPS[8])
	}
	if srvHTTPS[8].Handle[0].Upstreams[0].Dial != "127.0.0.1:8090" {
		t.Errorf("[8] pack static dial mismatch: %s", srvHTTPS[8].Handle[0].Upstreams[0].Dial)
	}

	// 9. User rule.
	if srvHTTPS[9].ID != "test-proxy" {
		t.Errorf("[9] expected user rule test-proxy, got %q", srvHTTPS[9].ID)
	}
	if matchPaths(srvHTTPS[9])[0] != "/my/*" {
		t.Errorf("[9] path mismatch: %v", matchPaths(srvHTTPS[9]))
	}
	if srvHTTPS[9].Handle[0].Upstreams[0].Dial != "127.0.0.1:3000" {
		t.Errorf("[9] user dial mismatch: %s", srvHTTPS[9].Handle[0].Upstreams[0].Dial)
	}

	// 10. Fallback (no match → catch-all).
	if srvHTTPS[10].ID != systemFallbackID {
		t.Errorf("[10] expected fallback id %q, got %q", systemFallbackID, srvHTTPS[10].ID)
	}
	if len(srvHTTPS[10].Match) != 0 {
		t.Errorf("[10] fallback should have no match (catch-all), got %+v", srvHTTPS[10].Match)
	}
	if srvHTTPS[10].Handle[0].Upstreams[0].Dial != "127.0.0.1:4321" {
		t.Errorf("[10] fallback dial mismatch: %s", srvHTTPS[10].Handle[0].Upstreams[0].Dial)
	}
}

// The pb API route marks JSON replies no-store (pb sends none itself, so a
// "cache everything" CDN could store responses that differ by caller) and
// leaves everything else alone. The public and the management server carry the
// same chain, and the on-wire shape has to be what Caddy's standalone `headers`
// handler expects (flattened `response`, not the nested reverse_proxy form).
func TestPBAPIRouteJSONNoStore(t *testing.T) {
	pub := pbAPIRoute(systemAPIRouteID)
	mgmt := pbAPIRoute("")
	if !reflect.DeepEqual(pub.Handle, mgmt.Handle) {
		t.Errorf("public and management pb API routes must share the handler chain")
	}
	if len(pub.Handle) != 2 || pub.Handle[0].Handler != "headers" || pub.Handle[1].Handler != "reverse_proxy" {
		t.Fatalf("want [headers, reverse_proxy], got %+v", pub.Handle)
	}
	if pub.Handle[1].Upstreams[0].Dial != pbAPIHost {
		t.Errorf("reverse_proxy should dial pb, got %s", pub.Handle[1].Upstreams[0].Dial)
	}

	resp := pub.Handle[0].Headers.Response
	if resp == nil || !resp.Deferred {
		t.Fatalf("header op must be deferred: it depends on the upstream's Content-Type (%+v)", resp)
	}
	if got := resp.Require.Headers["Content-Type"]; !slices.Equal(got, []string{"application/json*"}) {
		t.Errorf("response matcher should target JSON, got %v", got)
	}
	if got := resp.Set["Cache-Control"]; !slices.Equal(got, []string{CacheNoStore}) {
		t.Errorf("Cache-Control should be set to %q, got %v", CacheNoStore, got)
	}

	wire, err := json.Marshal(pub)
	if err != nil {
		t.Fatal(err)
	}
	var route struct {
		Handle []map[string]json.RawMessage `json:"handle"`
	}
	if err := json.Unmarshal(wire, &route); err != nil {
		t.Fatal(err)
	}
	if _, nested := route.Handle[0]["headers"]; nested {
		t.Errorf("standalone headers handler must not serialize a nested `headers` key: %s", wire)
	}
	for _, want := range []string{`"deferred":true`, `"Cache-Control":["no-store"]`, `"Content-Type":["application/json*"]`} {
		if !strings.Contains(string(route.Handle[0]["response"]), want) {
			t.Errorf("response ops missing %s: %s", want, route.Handle[0]["response"])
		}
	}
}

// The files route sandboxes script execution for direct visits (an SVG
// with <script> uploaded by an article:* author must not run in this
// origin when its /api/files/* URL is opened top-level) while leaving
// <img> embedding untouched, and must precede pbAPIRoute in both tables.
func TestPBFilesRouteSandboxHeaders(t *testing.T) {
	pub := pbFilesRoute(systemFilesRouteID)
	mgmt := pbFilesRoute("")
	if !reflect.DeepEqual(pub.Handle, mgmt.Handle) {
		t.Errorf("public and management files routes must share the handler chain")
	}
	if len(pub.Handle) != 2 || pub.Handle[0].Handler != "headers" || pub.Handle[1].Handler != "reverse_proxy" {
		t.Fatalf("want [headers, reverse_proxy], got %+v", pub.Handle)
	}
	if pub.Handle[1].Upstreams[0].Dial != pbAPIHost {
		t.Errorf("reverse_proxy should dial pb, got %s", pub.Handle[1].Upstreams[0].Dial)
	}
	if got := matchPaths(pub); len(got) != 1 || got[0] != "/api/files/*" {
		t.Errorf("files route should match only /api/files/*, got %v", got)
	}
	resp := pub.Handle[0].Headers.Response
	if resp == nil {
		t.Fatalf("headers handler must carry response ops: %+v", pub.Handle[0])
	}
	if got := resp.Set["Content-Security-Policy"]; !slices.Equal(got, []string{"default-src 'none'; sandbox"}) {
		t.Errorf("CSP should sandbox direct visits, got %v", got)
	}
	if got := resp.Set["X-Content-Type-Options"]; !slices.Equal(got, []string{"nosniff"}) {
		t.Errorf("nosniff should be set, got %v", got)
	}
	wire, err := json.Marshal(pub.Handle[0])
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`"Content-Security-Policy":["default-src 'none'; sandbox"]`, `"X-Content-Type-Options":["nosniff"]`} {
		if !strings.Contains(string(wire), want) {
			t.Errorf("wire form missing %s: %s", want, wire)
		}
	}
}

func TestBuildFullConfig_ArtalkUpstream(t *testing.T) {
	// With ArtalkUpstream set, an /comments/* → upstream system route is emitted.
	cfg, err := BuildFullConfig(BuildOpts{Email: "x@y.z", ArtalkUpstream: "127.0.0.1:23366"}, nil)
	if err != nil {
		t.Fatalf("BuildFullConfig: %v", err)
	}
	srvHTTPS := cfg.Apps.HTTP.Servers["srv_https"].Routes

	found := false
	for _, r := range srvHTTPS {
		if r.ID != systemArtalkRouteID {
			continue
		}
		found = true
		if len(r.Handle) != 2 {
			t.Errorf("artalk route should have 2 handlers (rewrite + reverse_proxy), got %d", len(r.Handle))
		}
		if r.Handle[0].Handler != "rewrite" || r.Handle[0].StripPathPrefix != "/comments" {
			t.Errorf("artalk first handler should be rewrite strip /comments, got %+v", r.Handle[0])
		}
		if r.Handle[1].Handler != "reverse_proxy" || len(r.Handle[1].Upstreams) != 1 || r.Handle[1].Upstreams[0].Dial != "127.0.0.1:23366" {
			t.Errorf("artalk second handler mismatch: %+v", r.Handle[1])
		}
		if matchPaths(r)[0] != "/comments/*" {
			t.Errorf("artalk path mismatch: %v", matchPaths(r))
		}
	}
	if !found {
		t.Fatal("expected artalk system route when ArtalkUpstream is set")
	}

	// Without ArtalkUpstream, no artalk route is emitted.
	cfg2, err := BuildFullConfig(BuildOpts{Email: "x@y.z"}, nil)
	if err != nil {
		t.Fatalf("BuildFullConfig: %v", err)
	}
	for _, r := range cfg2.Apps.HTTP.Servers["srv_https"].Routes {
		if r.ID == systemArtalkRouteID {
			t.Fatal("artalk route should not be emitted when ArtalkUpstream is empty")
		}
	}
}

// TestBuildFullConfigSSRFSafety asserts that every dial in the generated
// config is inside DefaultAllowlist. This catches accidental injection of an
// external dial into a system route (e.g. via a future refactor that lets
// opts.AstroTarget come from an untrusted source).
func TestBuildFullConfigSSRFSafety(t *testing.T) {
	userRules := []UserRule{{
		ID:   "safe-proxy",
		Type: "proxy",
		From: "/ext/*",
		To:   "http://10.0.0.5:9000", // private network — allowed by default
	}}

	cfg, err := BuildFullConfig(BuildOpts{Email: "x@y.z"}, userRules)
	if err != nil {
		t.Fatalf("BuildFullConfig: %v", err)
	}

	for serverName, srv := range cfg.Apps.HTTP.Servers {
		for i, r := range srv.Routes {
			for j, h := range r.Handle {
				for k, up := range h.Upstreams {
					if !isDialInDefaultAllowlist(up.Dial) {
						t.Errorf("SSRF violation: server %s route[%d].handle[%d].upstreams[%d].dial = %q is NOT in DefaultAllowlist",
							serverName, i, j, k, up.Dial)
					}
				}
			}
		}
	}
}

// TestBuildFullConfigRejectsBadUserRule asserts that a user rule pointing at
// a cloud-metadata endpoint is rejected by TranslateAll → ValidateTarget,
// causing BuildFullConfig to return an error rather than emit an unsafe config.
func TestBuildFullConfigRejectsBadUserRule(t *testing.T) {
	bad := []UserRule{{
		ID:   "metadata-steal",
		Type: "proxy",
		From: "/leak/*",
		To:   "http://169.254.169.254/latest/meta-data/",
	}}
	if _, err := BuildFullConfig(BuildOpts{Email: "x@y.z"}, bad); err == nil {
		t.Fatal("expected BuildFullConfig to reject SSRF user rule, got nil error")
	}
}

// isDialInDefaultAllowlist checks whether the host:port in a Caddy upstream
// dial is inside DefaultAllowlist. Used by TestBuildFullConfigSSRFSafety.
// This mirrors ValidateTarget's IP check but operates on the dial format
// (host:port) that appears in the marshaled JSON, not a full URL.
func isDialInDefaultAllowlist(dial string) bool {
	// Strip port. Caddy dials are host:port (or host:port with IPv6 brackets).
	host := dial
	if idx := strings.LastIndex(dial, ":"); idx > 0 {
		host = dial[:idx]
	}
	host = strings.Trim(host, "[]")
	for _, allowed := range DefaultAllowlist {
		if matchHostOrCIDR(host, allowed) {
			return true
		}
	}
	return false
}

// matchHostOrCIDR checks whether host falls in a CIDR or matches a hostname
// pattern. Simplified version of ssrf.go's internal helpers, duplicated here
// to avoid exporting test-only helpers from the main package.
func matchHostOrCIDR(host, pattern string) bool {
	// "localhost" / literal hostname match.
	if host == "localhost" || host == pattern {
		return true
	}
	// CIDR check.
	if ip := net.ParseIP(host); ip != nil {
		if _, network, err := net.ParseCIDR(pattern); err == nil {
			return network.Contains(ip)
		}
	}
	return false
}

// matchPaths returns the path patterns for a route (helper for logging/asserts).
func matchPaths(r caddyadmin.Route) []string {
	if len(r.Match) == 0 {
		return nil
	}
	return r.Match[0].Path
}

// handlerName returns the handler module name for a route (helper).
func handlerName(r caddyadmin.Route) string {
	if len(r.Handle) == 0 {
		return ""
	}
	return r.Handle[0].Handler
}

// --- HTTPOnly-mode tests ---

func TestBuildBootstrapConfig_HTTPOnly_NoTLS(t *testing.T) {
	cfg := BuildBootstrapConfig(BuildOpts{HTTPOnly: true})

	if cfg.Apps.TLS != nil {
		t.Errorf("HTTPOnly bootstrap must not include apps.tls, got %+v", cfg.Apps.TLS)
	}
	if _, ok := cfg.Apps.HTTP.Servers[srvPlain]; !ok {
		t.Errorf("HTTPOnly bootstrap should define srv_plain, got servers=%v", serverNames(cfg.Apps.HTTP))
	}
	if _, ok := cfg.Apps.HTTP.Servers[srvHTTPS]; ok {
		t.Error("HTTPOnly bootstrap must not define srv_https")
	}
	if _, ok := cfg.Apps.HTTP.Servers[srvHTTP]; ok {
		t.Error("HTTPOnly bootstrap must not define srv_http redirect")
	}

	plain := cfg.Apps.HTTP.Servers[srvPlain]
	if len(plain.Listen) != 1 || plain.Listen[0] != ":80" {
		t.Errorf("srv_plain should listen on :80, got %v", plain.Listen)
	}
	if len(plain.Routes) != 1 || plain.Routes[0].ID != maintenanceRouteID {
		t.Errorf("srv_plain should host the maintenance route, got %+v", plain.Routes)
	}
}

func TestBuildFullConfig_HTTPOnly_NoTLS(t *testing.T) {
	cfg, err := BuildFullConfig(BuildOpts{HTTPOnly: true}, nil)
	if err != nil {
		t.Fatalf("BuildFullConfig HTTPOnly: %v", err)
	}

	if cfg.Apps.TLS != nil {
		t.Errorf("HTTPOnly full config must not include apps.tls, got %+v", cfg.Apps.TLS)
	}

	plain := cfg.Apps.HTTP.Servers[srvPlain]
	if plain == nil {
		t.Fatalf("srv_plain missing")
	}
	if len(plain.Listen) != 1 || plain.Listen[0] != ":80" {
		t.Errorf("srv_plain :80 listen wrong: %v", plain.Listen)
	}

	// Route order must mirror the HTTPS path:
	//   system API → system admin → system cache rules → (user rules — none here) → Astro fallback
	wantHead := []string{systemFilesRouteID, systemAPIRouteID, systemAdminRouteID}
	if len(plain.Routes) < len(wantHead)+1 {
		t.Fatalf("srv_plain route count too small: got %d (%+v)", len(plain.Routes), plain.Routes)
	}
	for i, want := range wantHead {
		if plain.Routes[i].ID != want {
			t.Errorf("route[%d].ID: want %q, got %q", i, want, plain.Routes[i].ID)
		}
	}
	if plain.Routes[len(plain.Routes)-1].ID != systemFallbackID {
		t.Errorf("last route should be %q, got %q", systemFallbackID, plain.Routes[len(plain.Routes)-1].ID)
	}

	// User rules land between system cache rules and Astro fallback.
	cfg2, _ := BuildFullConfig(BuildOpts{HTTPOnly: true}, []UserRule{{
		ID: "test-user", Type: "redirect", From: "/old/*", To: "/new/",
	}})
	plain2 := cfg2.Apps.HTTP.Servers[srvPlain]
	ids := routeIDs(plain2.Routes)
	found := false
	for i, id := range ids {
		if id == "test-user" && i < len(ids)-1 && ids[i+1] == systemFallbackID {
			found = true
			break
		}
	}
	if !found {
		t.Errorf("user rule should sit immediately before fallback, got order: %v", ids)
	}
}

func TestBuildFullConfig_RouteIDsGloballyUnique(t *testing.T) {
	// Caddy >= 2.10 rejects a /load whose route @id repeats anywhere in the
	// config ("indexing config: duplicate ID ..."), which strands the site
	// in maintenance mode. The public server owns the system/static IDs;
	// the srv_mgmt mirror repeats the routes but must stay anonymous.
	// Surfaced by the alpine 3.24 / caddy 2.11 baseline bump.
	admin := t.TempDir()
	if err := os.MkdirAll(filepath.Join(admin, "client"), 0o755); err != nil {
		t.Fatal(err)
	}
	themes := t.TempDir()
	if err := os.MkdirAll(filepath.Join(themes, "base", "dist", "client"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(themes, "base", "dist", "server"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(themes, "base", "dist", "server", "entry.mjs"), []byte("export default {};"), 0o644); err != nil {
		t.Fatal(err)
	}
	rules := []UserRule{{ID: "test-proxy", Type: "proxy", From: "/my/*", To: "http://127.0.0.1:3000"}}

	for name, opts := range map[string]BuildOpts{
		"https":     {Email: "x@y.z", AdminDistDir: admin, ThemesDir: themes},
		"http-only": {Email: "x@y.z", AdminDistDir: admin, ThemesDir: themes, HTTPOnly: true},
	} {
		cfg, err := BuildFullConfig(opts, rules)
		if err != nil {
			t.Fatalf("%s: BuildFullConfig: %v", name, err)
		}
		seen := map[string]string{}
		for srvName, srv := range cfg.Apps.HTTP.Servers {
			for i, r := range srv.Routes {
				if r.ID == "" {
					continue
				}
				if prev, dup := seen[r.ID]; dup {
					t.Errorf("%s: duplicate route ID %q at %s and %s/routes/%d", name, r.ID, prev, srvName, i)
				}
				seen[r.ID] = srvName + "/routes/" + strconv.Itoa(i)
			}
		}
	}
}

func TestBuildTLSAppOnDemandPermission(t *testing.T) {
	// Caddy >= 2.11 provisions on-demand TLS only with a permission module,
	// and a config carrying BOTH 'ask' and 'permission' is a hard conflict
	// ("please use only the permission module"). Surfaced by the caddy
	// 2.8.4 -> 2.11.4 baseline bump.
	tlsApp := buildTLSApp("x@y.z", nil)
	od := tlsApp.Automation.OnDemand
	if od == nil || od.Permission == nil ||
		od.Permission.Module != "http" || od.Permission.Endpoint != askEndpoint {
		t.Fatalf("on_demand.permission must be the http module at %s, got %+v", askEndpoint, od)
	}
	if od.Ask != "" {
		t.Fatalf("deprecated on_demand.ask must not be emitted alongside permission, got %q", od.Ask)
	}
}

func routeIDs(routes []caddyadmin.Route) []string {
	out := make([]string, 0, len(routes))
	for _, r := range routes {
		out = append(out, r.ID)
	}
	return out
}

func serverNames(h *caddyadmin.HTTPApp) []string {
	out := make([]string, 0, len(h.Servers))
	for k := range h.Servers {
		out = append(out, k)
	}
	return out
}
