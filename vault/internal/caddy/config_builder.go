package caddy

// config_builder.go assembles caddyadmin.Config structs for the bootstrap
// (maintenance mode) and full runtime configurations.

import (
	"strings"

	"github.com/CornWorld/caddyadmin"
)

// BuildOpts controls how a Caddy config is generated. It is an internal
// parameter object — fields are never JSON-marshaled directly (tagged with
// `json:"-"`). dev vs. prod is selected via Variant.
type BuildOpts struct {
	// Variant selects between "prod" and "dev" semantics. Empty defaults to
	// "prod" (see Defaults).
	Variant string `json:"-"`

	// AstroTarget is the dial address of the Astro SSR (prod) or Astro dev
	// server (dev). Default "127.0.0.1:4321". Overridable via env so operators
	// can repoint the fallback without rebuilding.
	AstroTarget string `json:"-"`

	// Email is used for Let's Encrypt registration. Required for on-demand TLS
	// to actually issue certificates; an empty Email leaves the ACME issuer
	// without an email (Caddy will still run but LE has no account contact).
	Email string `json:"-"`

	// LogLevel sets Caddy's default logger level: debug / info / warn / error.
	// Defaults to "warn" in prod, "info" in dev.
	LogLevel string `json:"-"`

	// AllowedDomains is the site's TLS allowlist (site.allowedDomains). It
	// becomes the Subjects of the on-demand TLS automation policy. An empty
	// slice means "fully on-demand" — any domain the ask endpoint approves
	// gets a certificate. This matches vanblog's setup-window behavior.
	AllowedDomains []string `json:"-"`

	// RoutingAllowlist is the operator-configured SSRF host allowlist
	// (site.routingAllowlist) passed to TranslateAll so custom proxy targets
	// that pass preflight validation also pass full config assembly.
	RoutingAllowlist []string `json:"-"`

	// HTTPOnly, when true, produces a TLS-less config: a single server
	// listening on :80 hosts the same route table (system API → cache →
	// user rules → Astro fallback) and there is no apps.tls subtree, no
	// HTTP→HTTPS redirect, no on-demand TLS. Intended for operators who
	// terminate TLS at an external reverse proxy.
	HTTPOnly bool `json:"-"`

	// ThemesDir is the writable user-themes directory (a mounted volume at
	// /var/lib/vanblog/themes by default). Each built theme has dist/server +
	// dist/client. Caddy's file_server routes serve each theme's dist/client.
	// Default "/var/lib/vanblog/themes".
	ThemesDir string `json:"-"`
	// BuiltinThemesDir is the read-only themes directory baked into the image
	// (astro-build output under /build/themes). Runtime consumers merge the two
	// roots (user wins on name collision) so operator-installed themes override
	// or supplement the image's defaults. Default "/build/themes".
	BuiltinThemesDir string `json:"-"`

	// AdminDistDir is the standalone admin SSR build (app/vanblog-app →
	// app/dist). Its client assets are served at the root paths
	// (/_astro/*, /emoji-data.json, /robots.txt). Default "/build/app/dist"
	// (inside the workspace so runtime deps resolve like themes).
	AdminDistDir string `json:"-"`

	// Version is a build identifier (git commit + timestamp) injected at
	// Docker build time. When non-empty, it is used as a fallback weak ETag
	// on system cache rules so that re-deploying a new image invalidates
	// browser caches even for URLs whose content hash hasn't changed.
	Version string `json:"-"`

	// ArtalkUpstream, when non-empty, emits a system route /comments/* →
	// <ArtalkUpstream> with the /comments prefix stripped (Artalk has no
	// base_path option and serves at root). For the in-container sidecar it's
	// "127.0.0.1:23366" when site.commentsProvider is artalk. For an
	// external Artalk container in a compose multi-service setup, set
	// VANBLOG_ARTALK_UPSTREAM=artalk:23366.
	ArtalkUpstream string `json:"-"`
}

// Defaults fills zero-value fields with sensible defaults.
func (o *BuildOpts) Defaults() {
	if o.Variant == "" {
		o.Variant = "prod"
	}
	if o.AstroTarget == "" {
		o.AstroTarget = "127.0.0.1:4321"
	}
	if o.LogLevel == "" {
		if o.Variant == "dev" {
			o.LogLevel = "INFO"
		} else {
			o.LogLevel = "WARN"
		}
	}
	if o.ThemesDir == "" {
		o.ThemesDir = "/var/lib/vanblog/themes"
	}
	if o.BuiltinThemesDir == "" {
		o.BuiltinThemesDir = "/build/themes"
	}
	if o.AdminDistDir == "" {
		o.AdminDistDir = "/build/app/dist"
	}
	// Caddy uses zapcore levels which MUST be uppercase
	// (DEBUG / INFO / WARN / ERROR / PANIC). A user may have set a lowercase
	// value via env or an older site record — normalize to uppercase so the
	// emitted config is always accepted by Caddy.
	o.LogLevel = strings.ToUpper(o.LogLevel)
}

// maintenanceHTML is the 503 page body served while the full config is loading.
// Do not change the copy without coordinating — operators rely on the Chinese
// wording matching release notes.
const maintenanceHTML = `<!doctype html><html><head><meta charset="utf-8"><title>VanBlog 启动中</title></head><body><h1>VanBlog 正在启动,请稍候…</h1><p>页面将在几秒后自动刷新。</p></body></html>`

// Default constants for the generated configs. Centralized here so that
// security-relevant values (admin origins, ask endpoint, storage root) are
// not sprinkled across functions.
const (
	// adminListen is loopback-only by design. Exposing the admin API to the
	// network is a remote-takeover vector.
	adminListen = "127.0.0.1:2019"
	// adminOrigins is the zero-trust allowlist. MUST NOT contain "*".
	// Caddy matches request Host/Origin *literally* (including port) —
	// "127.0.0.1" without a port does NOT match a request whose Host is
	// "127.0.0.1:2019", so the admin endpoint would return 403 to clients
	// inside the container (wget, pb's own http.Client). Include both forms.
	adminOrigins  = "127.0.0.1:2019"
	storageModule = "file_system"
	storageRoot   = "/data/caddy"

	// Log writer — Caddy's canonical JSON models this as an object, not a
	// single "file <path>" string. Match docker/bootstrap.json exactly so a
	// generated bootstrap config is byte-equivalent to the static one.
	logWriterOutput = "file"
	logFilename     = "/var/log/caddy.log"

	// Caddy talks to PB over the private loopback binding. This is not an
	// externally configurable upstream: docs/internal/lessons-learned.md §5.2 and
	// docs/reference/deployment.md require external traffic to enter via
	// Caddy, while PB itself stays on 127.0.0.1:8090.
	askEndpoint = "http://127.0.0.1:8090/api/hooks/caddy/ask"

	// Internal endpoints (trusted; bypass SSRF validation by design).
	pbAPIHost = "127.0.0.1:8090"

	// Artalk endpoint — trusted internal loopback (same SSRF-bypass
	// reasoning as pbAPIHost). Emitted only when site.commentsProvider=artalk.
	artalkAPIHost = "127.0.0.1:23366"
	artalkPath    = "/comments"

	// Server names — stable so tests and operators can reference them.
	// IMPORTANT: docker/bootstrap.json uses srv_https / srv_http / srv_mgmt.
	// Keeping the same names here lets GetTLSStatus probe the live config by
	// the same server key regardless of whether Caddy is running the static
	// bootstrap JSON or a Go-generated full config.
	srvHTTPS = "srv_https" // :443
	srvHTTP  = "srv_http"  // :80 redirect
	srvMgmt  = "srv_mgmt"
	// srvPlain is the single :80 server used in HTTPOnly mode, replacing
	// both srv_https and srv_http. Same name in docker/bootstrap-http-only.json
	// so status detection works uniformly.
	srvPlain = "srv_plain" // :80 (HTTPOnly mode)

	// Stable @id values for system-managed routes. Users can override via
	// site.routing using the same IDs (Caddy @id semantics).
	systemFilesRouteID  = "vanblog-system-files"
	systemAPIRouteID    = "vanblog-system-api"
	systemAdminRouteID  = "vanblog-system-pb-admin"
	systemArtalkRouteID = "vanblog-system-artalk"
	systemFallbackID    = "vanblog-system-fallback"
)

// feedRootPaths:站点根的 feed/sitemap 别名,与 /api/* 一并反代到 pb。上游
// 原版后端在根路径服务这些 URL(vendor RssButton/AuthorCard 的既有契约,且
// 同列 ReservedPaths);pb 侧由 internal/feed 注册同名路由。
var feedRootPaths = []string{"/feed.xml", "/atom.xml", "/feed.json", "/sitemap.xml", "/llms.txt", "/llms-full.txt", "/post/*.md", "/posts/*.md"}

const (

	// Bootstrap-stage @id values. Prefixed `vanblog-bootstrap-*` to match
	// docker/bootstrap.json (the static self-bootstrapping config) so that
	// GetTLSStatus can detect "still in maintenance mode" by looking for
	// vanblog-bootstrap-maintenance in the live Caddy config regardless of
	// whether the maintenance route came from the static JSON or from
	// BuildBootstrapConfig.
	maintenanceRouteID  = "vanblog-bootstrap-maintenance"
	httpRedirectRouteID = "vanblog-bootstrap-redirect"
)

// BuildBootstrapConfig generates the maintenance-mode config Caddy boots with.
//
// Semantics:
//   - admin.listen = "127.0.0.1:2019", origins = ["127.0.0.1"] (zero-trust)
//   - storage.file_system.root = "/data/caddy"
//   - tls.automation: on-demand with ask endpoint + single ACME issuer
//   - logging: file /var/log/caddy.log at opts.LogLevel
//   - :443 returns 503 + Retry-After: 30 + maintenance HTML
//   - :80 redirects to HTTPS (301, via static_response + Location header)
//   - :8080 reverse-proxies /api/* and /_/* to pb, everything else to Astro
//
// The management :8080 listener is critical: it keeps the admin UI reachable
// even if LoadConfig (Phase 3) fails and the site is stuck on the bootstrap
// config. Without it, operators would be locked out.
//
// No listener_wrappers / http_redirect on the :443 server — Caddy's automatic
// HTTPS handles redirects itself when :80 is not declared; declaring :80
// explicitly via srv1 takes precedence and is what we want.
func BuildBootstrapConfig(opts BuildOpts) caddyadmin.Config {
	opts.Defaults()

	if opts.HTTPOnly {
		return buildBootstrapHTTPOnly(opts)
	}

	return caddyadmin.Config{
		Admin: &caddyadmin.AdminConfig{
			Listen:  adminListen,
			Origins: []string{adminOrigins},
		},
		Logs: &caddyadmin.LogsConfig{
			Logs: map[string]caddyadmin.LogEntry{
				"default": {
					Writer: &caddyadmin.LogWriter{
						Output:   logWriterOutput,
						Filename: logFilename,
					},
					Level: opts.LogLevel,
				},
			},
		},
		Storage: &caddyadmin.Storage{
			Module: storageModule,
			Root:   storageRoot,
		},
		Apps: &caddyadmin.Apps{
			HTTP: &caddyadmin.HTTPApp{
				Servers: map[string]*caddyadmin.Server{
					srvHTTPS: {
						Listen: []string{":443"},
						Routes: []caddyadmin.Route{
							{
								ID: maintenanceRouteID,
								Match: []caddyadmin.MatchRule{{
									Path: []string{"/*"},
								}},
								Handle: []caddyadmin.Handler{{
									Handler:    "static_response",
									StatusCode: 503,
									Headers: &caddyadmin.HeaderPolicy{
										Response: &caddyadmin.HeaderOps{
											Set: map[string][]string{
												"Retry-After":  {"30"},
												"Content-Type": {"text/html; charset=utf-8"},
											},
										},
									},
									Body: maintenanceHTML,
								}},
							},
						},
					},
					srvHTTP: {
						Listen: []string{":80"},
						Routes: []caddyadmin.Route{
							{
								ID: httpRedirectRouteID,
								Match: []caddyadmin.MatchRule{{
									Path: []string{"/*"},
								}},
								Handle: []caddyadmin.Handler{{
									Handler:    "static_response",
									StatusCode: 301,
									Headers: &caddyadmin.HeaderPolicy{
										Response: &caddyadmin.HeaderOps{
											Set: map[string][]string{
												"Location": {"https://{host}{uri}"},
											},
										},
									},
								}},
							},
						},
					},
					srvMgmt: buildManagementServerRoutes(opts),
				},
			},
			TLS: buildTLSApp(opts.Email, opts.AllowedDomains),
		},
	}
}

// BuildFullConfig generates the complete runtime Caddy config.
//
// Route order on the HTTPS server (:443) is **order-sensitive** and is
// documented here as the contract operators and tests rely on:
//  1. System API routes (vanblog-system-api, vanblog-system-pb-admin):
//     `/api/*` and `/_/*` reverse-proxied to pb. These win first because
//     they are the most specific reserved paths.
//  2. System static routes (buildStaticRoutes): Caddy file_server routes
//     serving built static assets directly from disk, with two cache tiers
//     (content-hashed _astro → immutable; stable files → must-revalidate).
//     They come before user rules so they cannot be shadowed accidentally.
//  3. User rules: translated via TranslateAll (which also runs SSRF +
//     reserved-path validation). Any failure aborts the whole build.
//  4. Fallback (vanblog-system-fallback): reverse_proxy to opts.AstroTarget.
//     Catches everything not matched above.
//
// See static_routes.go for the static route model.
//
// The HTTP (:80) and management (:8080) servers mirror BuildBootstrapConfig.
//
// SSRF safety: the system routes' dials (127.0.0.1:8090, opts.AstroTarget)
// are trusted internal endpoints and do NOT go through ValidateTarget — this
// is by design. User-supplied targets DO go through TranslateAll →
// ValidateTarget. TestBuildFullConfigSSRFSafety asserts that the marshaled
// output only contains dials inside DefaultAllowlist.
func BuildFullConfig(opts BuildOpts, userRules []UserRule) (caddyadmin.Config, error) {
	opts.Defaults()

	if opts.HTTPOnly {
		return buildFullHTTPOnly(opts, userRules)
	}

	httpsRoutes, err := buildFullRouteTable(opts, userRules)
	if err != nil {
		return caddyadmin.Config{}, err
	}

	return caddyadmin.Config{
		Admin: &caddyadmin.AdminConfig{
			Listen:  adminListen,
			Origins: []string{adminOrigins},
		},
		Logs: &caddyadmin.LogsConfig{
			Logs: map[string]caddyadmin.LogEntry{
				"default": {
					Writer: &caddyadmin.LogWriter{
						Output:   logWriterOutput,
						Filename: logFilename,
					},
					Level: opts.LogLevel,
				},
			},
		},
		Storage: &caddyadmin.Storage{
			Module: storageModule,
			Root:   storageRoot,
		},
		Apps: &caddyadmin.Apps{
			HTTP: &caddyadmin.HTTPApp{
				Servers: map[string]*caddyadmin.Server{
					srvHTTPS: {
						Listen: []string{":443"},
						Routes: httpsRoutes,
					},
					srvHTTP: {
						Listen: []string{":80"},
						Routes: []caddyadmin.Route{
							{
								ID: httpRedirectRouteID,
								Match: []caddyadmin.MatchRule{{
									Path: []string{"/*"},
								}},
								Handle: []caddyadmin.Handler{{
									Handler:    "static_response",
									StatusCode: 301,
									Headers: &caddyadmin.HeaderPolicy{
										Response: &caddyadmin.HeaderOps{
											Set: map[string][]string{
												"Location": {"https://{host}{uri}"},
											},
										},
									},
								}},
							},
						},
					},
					srvMgmt: buildManagementServerRoutes(opts),
				},
			},
			TLS: buildTLSApp(opts.Email, opts.AllowedDomains),
		},
	}, nil
}

// buildFullRouteTable assembles the route table shared by the HTTPS and
// HTTPOnly full configs:
//  1. system API + PB admin (reserved paths)
//  2. system static file_server routes (content-hashed _astro → immutable,
//     stable files → must-revalidate)
//  3. translated user rules (site.routing)
//  4. Astro fallback (terminal, catches everything else)
func buildFullRouteTable(opts BuildOpts, userRules []UserRule) ([]caddyadmin.Route, error) {
	rules, err := TranslateAll(userRules, opts.RoutingAllowlist)
	if err != nil {
		return nil, err
	}
	routes := make([]caddyadmin.Route, 0, 3+len(rules)+1)
	routes = append(routes,
		pbFilesRoute(systemFilesRouteID),
		pbAPIRoute(systemAPIRouteID),
		caddyadmin.Route{
			ID:    systemAdminRouteID,
			Match: []caddyadmin.MatchRule{{Path: []string{"/_/*"}}},
			Handle: []caddyadmin.Handler{{
				Handler:   "reverse_proxy",
				Upstreams: []caddyadmin.Upstream{{Dial: pbAPIHost}},
			}},
		},
	)
	if opts.ArtalkUpstream != "" {
		routes = append(routes, caddyadmin.Route{
			ID:    systemArtalkRouteID,
			Match: []caddyadmin.MatchRule{{Path: []string{artalkPath + "/*"}}},
			Handle: []caddyadmin.Handler{
				{Handler: "rewrite", StripPathPrefix: artalkPath},
				{Handler: "reverse_proxy", Upstreams: []caddyadmin.Upstream{{Dial: opts.ArtalkUpstream}}},
			},
		})
	}
	routes = append(routes, buildStaticRoutes(opts)...)
	// Pack static assets: one catch-all route reverse-proxied to pb, which
	// serves them live from the merged (builtin + user, user-wins) pack
	// directories — installing a pack into the volume takes effect without
	// a Caddy resync. ETag + must-revalidate semantics live in the pb
	// handler (vault/internal/pack/routes.go).
	routes = append(routes, caddyadmin.Route{
		ID:    "vanblog-system-pack-static",
		Match: []caddyadmin.MatchRule{{Path: []string{"/pack-static/*"}}},
		Handle: []caddyadmin.Handler{{
			Handler:   "reverse_proxy",
			Upstreams: []caddyadmin.Upstream{{Dial: pbAPIHost}},
		}},
	})
	routes = append(routes, rules...)
	routes = append(routes, caddyadmin.Route{
		ID: systemFallbackID,
		// No Match → catch-all (terminal).
		Handle: []caddyadmin.Handler{{
			Handler:   "reverse_proxy",
			Upstreams: []caddyadmin.Upstream{{Dial: opts.AstroTarget}},
		}},
	})
	return routes, nil
}

// pbFilesRoute reverse-proxies PocketBase file serving (/api/files/*) with
// script execution switched off for direct visits: an SVG uploaded by a
// lower-privilege author (media write allows article:* holders) carries
// <script> that would run in this origin when the file URL is opened
// top-level. CSP sandbox + nosniff neutralize that while <img> embedding
// (the normal use) stays unaffected. Must precede pbAPIRoute, whose
// /api/* match would otherwise swallow the path.
func pbFilesRoute(id string) caddyadmin.Route {
	return caddyadmin.Route{
		ID:    id,
		Match: []caddyadmin.MatchRule{{Path: []string{"/api/files/*"}}},
		Handle: []caddyadmin.Handler{
			{
				Handler: "headers",
				Headers: &caddyadmin.HeaderPolicy{
					Response: &caddyadmin.HeaderOps{
						Set: map[string][]string{
							"Content-Security-Policy": {"default-src 'none'; sandbox"},
							"X-Content-Type-Options":  {"nosniff"},
						},
					},
				},
			},
			{Handler: "reverse_proxy", Upstreams: []caddyadmin.Upstream{{Dial: pbAPIHost}}},
		},
	}
}

// pbAPIRoute builds the route that reverse-proxies the PocketBase API (plus
// the root feed aliases). pb sends its JSON without a Cache-Control header, so
// a CDN in front running a "cache everything" rule would be free to store
// replies that differ by caller — an authenticated admin's list next to an
// anonymous one. JSON is therefore marked no-store here. The header op is
// deferred and gated on the response's Content-Type, so whatever pb stamps
// itself (files, realtime) and the non-JSON endpoints (feed, palette.css) pass
// through untouched.
func pbAPIRoute(id string) caddyadmin.Route {
	return caddyadmin.Route{
		ID:    id,
		Match: []caddyadmin.MatchRule{{Path: append([]string{"/api/*"}, feedRootPaths...)}},
		Handle: []caddyadmin.Handler{
			{
				Handler: "headers",
				Headers: &caddyadmin.HeaderPolicy{
					Response: &caddyadmin.HeaderOps{
						Deferred: true,
						Require: &caddyadmin.ResponseMatcher{
							Headers: map[string][]string{"Content-Type": {"application/json*"}},
						},
						Set: map[string][]string{"Cache-Control": {CacheNoStore}},
					},
				},
			},
			{Handler: "reverse_proxy", Upstreams: []caddyadmin.Upstream{{Dial: pbAPIHost}}},
		},
	}
}

// buildManagementServerRoutes returns the :8080 server definition shared by
// both bootstrap and full configs. It proxies /api/* and /_/* to pb (so the
// admin UI / API work even during maintenance mode), serves the same static
// file_server routes as the main site (so the Astro admin's /_astro/* assets
// load in recovery mode), and everything else to Astro.
func buildManagementServerRoutes(opts BuildOpts) *caddyadmin.Server {
	routes := []caddyadmin.Route{
		pbFilesRoute(""),
		pbAPIRoute(""),
		{
			Match: []caddyadmin.MatchRule{{Path: []string{"/_/*"}}},
			Handle: []caddyadmin.Handler{{
				Handler:   "reverse_proxy",
				Upstreams: []caddyadmin.Upstream{{Dial: pbAPIHost}},
			}},
		},
	}
	// Mirror the public table's static routes WITHOUT their @id values:
	// Caddy >= 2.10 rejects a /load whose route IDs repeat across servers
	// ("indexing config: duplicate ID ..."), and the public server owns
	// these IDs — user overrides via site.routing and status probes target
	// the public surface. The mgmt mirror is not individually addressable.
	for _, r := range buildStaticRoutes(opts) {
		r.ID = ""
		routes = append(routes, r)
	}
	// Pack 前端资产与静态路由同理镜像(去 ID):dev 拓扑里 :8080 是唯一发布
	// 的 HTTP 面,pack 的 <link>/<script> 注入 URL 全走 /pack-static/*——
	// 缺这条时 dev 全站 pack 样式/脚本 404(2026-10-04 e2e L1 爬链发现;
	// pack.go 的活目录直出对 pb 直连本就 200,缺口只在路由表)。
	routes = append(routes, caddyadmin.Route{
		Match: []caddyadmin.MatchRule{{Path: []string{"/pack-static/*"}}},
		Handle: []caddyadmin.Handler{{
			Handler:   "reverse_proxy",
			Upstreams: []caddyadmin.Upstream{{Dial: pbAPIHost}},
		}},
	})
	routes = append(routes, caddyadmin.Route{
		// Catch-all fallback to Astro.
		Handle: []caddyadmin.Handler{{
			Handler:   "reverse_proxy",
			Upstreams: []caddyadmin.Upstream{{Dial: opts.AstroTarget}},
		}},
	})
	return &caddyadmin.Server{Listen: []string{":8080"}, Routes: routes}
}

// buildTLSApp returns the apps.tls subtree shared by both configs:
//   - One automation policy with on_demand=true and a single ACME issuer
//     using opts.Email. When AllowedDomains is non-empty, it becomes the
//     subjects allowlist; empty means fully on-demand (the ask endpoint is
//     the only gate).
//   - The on_demand.ask endpoint points at vanblog's own /api/hooks/caddy/ask,
//     which returns 2xx for allowed domains. This is the core of vanblog's
//     on-demand TLS allowlist.
func buildTLSApp(email string, allowedDomains []string) *caddyadmin.TLSApp {
	policy := caddyadmin.AutomationPolicy{
		OnDemand: true,
		Issuers: []caddyadmin.Issuer{{
			Module: "acme",
			Email:  email,
		}},
	}
	if len(allowedDomains) > 0 {
		policy.Subjects = allowedDomains
	}
	return &caddyadmin.TLSApp{
		Automation: &caddyadmin.Automation{
			Policies: []caddyadmin.AutomationPolicy{policy},
			// Caddy >= 2.11 requires a permission module for on-demand TLS
			// and rejects a config that still carries the deprecated bare
			// "ask" (or sets both — that is a hard conflict). The http
			// permission module is the drop-in successor: same endpoint
			// protocol (2xx allows, ?domain= param appended, no redirects).
			OnDemand: &caddyadmin.OnDemandTLS{
				Permission: &caddyadmin.PermissionHTTP{
					Module:   "http",
					Endpoint: askEndpoint,
				},
			},
		},
	}
}

// --- HTTPOnly-mode builders -----------------------------------------------

// buildPlainServers constructs the server map for HTTPOnly mode:
//   - srvPlain: single :80 server hosting all routes (no TLS)
//   - srvMgmt:  the usual :8080 management fallback (still useful for
//     operators who expose it via an extra published port)
//
// No srv_https, no srv_http redirect — those exist only for the HTTPS
// terminating path.
func buildPlainServers(opts BuildOpts, plainRoutes []caddyadmin.Route) map[string]*caddyadmin.Server {
	return map[string]*caddyadmin.Server{
		srvPlain: {
			Listen: []string{":80"},
			Routes: plainRoutes,
		},
		srvMgmt: buildManagementServerRoutes(opts),
	}
}

// buildBootstrapHTTPOnly mirrors BuildBootstrapConfig but for HTTPOnly mode:
// maintenance 503 page on :80, no TLS app, no HTTP→HTTPS redirect.
func buildBootstrapHTTPOnly(opts BuildOpts) caddyadmin.Config {
	maintenanceRoute := caddyadmin.Route{
		ID: maintenanceRouteID,
		Match: []caddyadmin.MatchRule{{
			Path: []string{"/*"},
		}},
		Handle: []caddyadmin.Handler{{
			Handler:    "static_response",
			StatusCode: 503,
			Headers: &caddyadmin.HeaderPolicy{
				Response: &caddyadmin.HeaderOps{
					Set: map[string][]string{
						"Retry-After":  {"30"},
						"Content-Type": {"text/html; charset=utf-8"},
					},
				},
			},
			Body: maintenanceHTML,
		}},
	}

	return caddyadmin.Config{
		Admin: &caddyadmin.AdminConfig{
			Listen:  adminListen,
			Origins: []string{adminOrigins},
		},
		Logs: &caddyadmin.LogsConfig{
			Logs: map[string]caddyadmin.LogEntry{
				"default": {
					Writer: &caddyadmin.LogWriter{
						Output:   logWriterOutput,
						Filename: logFilename,
					},
					Level: opts.LogLevel,
				},
			},
		},
		Storage: &caddyadmin.Storage{
			Module: storageModule,
			Root:   storageRoot,
		},
		Apps: &caddyadmin.Apps{
			HTTP: &caddyadmin.HTTPApp{
				Servers: buildPlainServers(opts, []caddyadmin.Route{maintenanceRoute}),
			},
			// TLS intentionally omitted — external proxy terminates HTTPS.
		},
	}
}

// buildFullHTTPOnly mirrors BuildFullConfig but for HTTPOnly mode: full
// route table on :80, no TLS app. Route order on srvPlain is identical to
// the HTTPS path's srv_https ordering so user-facing behavior is unchanged.
func buildFullHTTPOnly(opts BuildOpts, userRules []UserRule) (caddyadmin.Config, error) {
	httpsRoutes, err := buildFullRouteTable(opts, userRules)
	if err != nil {
		return caddyadmin.Config{}, err
	}

	return caddyadmin.Config{
		Admin: &caddyadmin.AdminConfig{
			Listen:  adminListen,
			Origins: []string{adminOrigins},
		},
		Logs: &caddyadmin.LogsConfig{
			Logs: map[string]caddyadmin.LogEntry{
				"default": {
					Writer: &caddyadmin.LogWriter{
						Output:   logWriterOutput,
						Filename: logFilename,
					},
					Level: opts.LogLevel,
				},
			},
		},
		Storage: &caddyadmin.Storage{
			Module: storageModule,
			Root:   storageRoot,
		},
		Apps: &caddyadmin.Apps{
			HTTP: &caddyadmin.HTTPApp{
				Servers: buildPlainServers(opts, httpsRoutes),
			},
		},
	}, nil
}
