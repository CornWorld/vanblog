package main

import (
	"crypto/rand"
	"fmt"
	"io/fs"
	"log"
	"log/slog"
	"net/http"
	"net/http/pprof"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/plugins/jsvm"
	"github.com/pocketbase/pocketbase/plugins/migratecmd"
	"github.com/spf13/cobra"

	"github.com/cornworld/vanblog/internal/admin"
	"github.com/cornworld/vanblog/internal/agent"
	"github.com/cornworld/vanblog/internal/article"
	"github.com/cornworld/vanblog/internal/audit"
	"github.com/cornworld/vanblog/internal/bootstrap"
	"github.com/cornworld/vanblog/internal/caddy"
	"github.com/cornworld/vanblog/internal/commentssso"
	"github.com/cornworld/vanblog/internal/demo"
	"github.com/cornworld/vanblog/internal/devseed"
	"github.com/cornworld/vanblog/internal/feed"
	"github.com/cornworld/vanblog/internal/mcp"
	"github.com/cornworld/vanblog/internal/media"
	"github.com/cornworld/vanblog/internal/migration"
	"github.com/cornworld/vanblog/internal/pack"
	"github.com/cornworld/vanblog/internal/packcli"
	"github.com/cornworld/vanblog/internal/palette"
	"github.com/cornworld/vanblog/internal/revisions"
	"github.com/cornworld/vanblog/internal/schema"
	"github.com/cornworld/vanblog/internal/system"
	"github.com/cornworld/vanblog/internal/theme"
	"github.com/cornworld/vanblog/internal/traceid"
	"github.com/cornworld/vanblog/internal/validation"
	"github.com/cornworld/vanblog/internal/visits"
	_ "github.com/cornworld/vanblog/pb_migrations"
)

func resolveCoreSchemaSource(path string) (validation.ModelSource, error) {
	if path == "" {
		return nil, fmt.Errorf("core schema artifact path is required; pass --coreSchemaPath")
	}
	info, err := os.Stat(path)
	if err != nil {
		return nil, fmt.Errorf("core schema artifact %q is unavailable: %w", path, err)
	}
	if info.IsDir() {
		return nil, fmt.Errorf("core schema artifact %q is a directory", path)
	}
	return validation.ArtifactSource{FS: os.DirFS(filepath.Dir(path)), Name: "core", Path: filepath.Base(path)}, nil
}

// bootID correlates all log/fatal lines of one process start — in a crash
// loop, repeating failures show DIFFERENT ids (new boot each time); the
// error text tells whether it is the same failure.
var bootID = func() string {
	b := make([]byte, 4)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("bt_%d", os.Getpid())
	}
	return fmt.Sprintf("bt_%x", b)
}()

// printHookReport renders preflight failures PHP-style: file, parser
// message, offending source line with a caret. Written to stderr so the
// entrypoint's restart log keeps every attempt.
func printHookReport(fatal, excluded []pack.Failure) {
	fmt.Fprintf(os.Stderr, "\n================================================================\n")
	fmt.Fprintf(os.Stderr, "VANBLOG hook 预检报告 (boot %s)\n", bootID)
	for _, f := range fatal {
		fmt.Fprintf(os.Stderr, "\n[FATAL] %s %s\n  %s\n", f.Owner, f.Path, f.Message)
		if f.Snippet != "" {
			fmt.Fprintln(os.Stderr, f.Snippet)
		}
	}
	for _, f := range excluded {
		fmt.Fprintf(os.Stderr, "\n[EXCLUDED] %s %s — 站点将不带此钩子启动,管理员请查看 audits (hook.load.failed)\n", f.Owner, f.Path)
		fmt.Fprintf(os.Stderr, "  %s\n", f.Message)
		if f.Snippet != "" {
			fmt.Fprintln(os.Stderr, f.Snippet)
		}
	}
	fmt.Fprintf(os.Stderr, "================================================================\n\n")
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "pack" {
		os.Exit(packcli.Main(os.Args[2:]))
	}

	app := pocketbase.New()
	var hooksDir string
	var hooksWatch bool
	var hooksPool int
	var migrationsDir string
	var automigrate bool
	var builtinPacksDir string
	var packsDir string
	var packRuntimeDir string
	var coreSchemaPath string
	app.RootCmd.PersistentFlags().StringVar(&hooksDir, "hooksDir", "", "the directory with the JS app hooks")
	app.RootCmd.PersistentFlags().BoolVar(&hooksWatch, "hooksWatch", true, "auto reload the app on pb_hooks file change (UNIX only)")
	app.RootCmd.PersistentFlags().IntVar(&hooksPool, "hooksPool", 64, "the total prewarm goja.Runtime instances for the JS app hooks execution")
	app.RootCmd.PersistentFlags().StringVar(&migrationsDir, "migrationsDir", "", "the directory with the user defined JS migrations")
	app.RootCmd.PersistentFlags().BoolVar(&automigrate, "automigrate", true, "enable/disable auto execution of JS migrations")
	app.RootCmd.PersistentFlags().StringVar(&builtinPacksDir, "builtinPacksDir", "/packs", "the directory with builtin Pack resources")
	app.RootCmd.PersistentFlags().StringVar(&packsDir, "packsDir", "", "the directory with local Pack overrides")
	app.RootCmd.PersistentFlags().StringVar(&packRuntimeDir, "packRuntimeDir", "", "private directory for staged Pack runtime resources")
	app.RootCmd.PersistentFlags().StringVar(&coreSchemaPath, "coreSchemaPath", "runtime/core-schema/models.js", "path to the generated core schema artifact")
	// Deterministic per-PID runtime dir. execve restarts (hooksWatch) keep
	// the PID, so restarts reuse the same dir instead of leaking a fresh
	// vanblog-hooks-* temp dir per restart. Removing it here is safe: the
	// previous process image with this PID is gone by the time we run.
	privateRuntimeDir := filepath.Join(os.TempDir(), fmt.Sprintf("vanblog-hooks-%d", os.Getpid()))
	if err := os.RemoveAll(privateRuntimeDir); err != nil {
		slog.Error("clear private Pack runtime directory", "err", err)
		os.Exit(1)
	}
	if err := os.MkdirAll(privateRuntimeDir, 0o700); err != nil {
		slog.Error("create private Pack runtime directory", "err", err)
		os.Exit(1)
	}
	staging := filepath.Join(privateRuntimeDir, "pb_hooks")

	// --- Force flag parsing for pack flags (packsDir / builtinPacksDir) ---
	// PocketBase's New() runs eagerParseFlags before main.go registers its own
	// persistent flags (below), so packsDir/builtinPacksDir stay "" here.
	// Cobra allows repeated ParseFlags; this resolves our flags before the pack
	// resolution block runs. app.Start() → Execute() will re-parse harmlessly.
	_ = app.RootCmd.ParseFlags(os.Args[1:])

	// Utility subcommands (seed/superuser) skip pack resolution, hook and
	// migration staging, and JSVM registration entirely: they must run on
	// machines without /packs or pb_hooks (e.g. a host running `vanblog seed`).
	// serve/migrate keep the full staging path.
	utilityCmd := len(os.Args) > 1 && func() bool {
		switch os.Args[1] {
		case "seed", "superuser":
			return true
		}
		return false
	}()
	loadablePacks := []pack.Pack{}
	// Hot-reload plumbing, populated inside the pack-resolution block below:
	// hookSources are the SOURCE hook/migration dirs to watch; restageRuntime
	// re-stages them into the staging copies. Started from OnServe once the
	// app is up (see watchHookSources).
	var hookSources []string
	var restageRuntime func() error
	if !utilityCmd {
		// --- Pack resolution and hook staging (before JSVM registration) ---
		// jsvm.MustRegister calls registerHooks() immediately, which reads HooksDir.
		// We must resolve and stage hooks BEFORE that call so JSVM sees the files.
		coreHooksDir := hooksDir
		if coreHooksDir == "" {
			coreHooksDir = "pb_hooks"
			if _, err := os.Stat(coreHooksDir); err != nil {
				coreHooksDir = "/pb_hooks"
			}
		}
		builtins, err := pack.Builtins(os.DirFS(builtinPacksDir))
		if err != nil {
			slog.Error("load builtin packs", "err", err)
			os.Exit(1)
		}
		var locals []pack.Pack
		if packsDir != "" {
			locals, err = pack.DiscoverLocal(packsDir)
			if err != nil {
				slog.Error("load local packs", "err", err)
				os.Exit(1)
			}
		}
		// Single resolution pass with diagnostics: surfaces override warnings
		// (e.g. local pack pinned to an older version than builtin) without
		// running the whole validate + sort + semver compare twice.
		resolved, overrideWarnings, err := pack.ResolveWithDiagnostics(builtins, locals)
		if err != nil {
			slog.Error("resolve packs", "err", err)
			os.Exit(1)
		}
		for _, warning := range overrideWarnings {
			slog.Warn("[vanblog] pack local override is older than builtin", "pack", warning.Pack, "local", warning.LocalVersion, "builtin", warning.BuiltinVersion)
		}
		if err := pack.ValidateV0(resolved); err != nil {
			slog.Error("validate packs", "err", err)
			os.Exit(1)
		}
		loadable, warnings, err := pack.RuntimeLoadableV0(resolved)
		if err != nil {
			slog.Error("runtime loadability check", "err", err)
			os.Exit(1)
		}
		for _, warning := range warnings {
			slog.Warn("[vanblog] pack skipped, run vanblog pack build with the dev image", "pack", warning.Pack, "reason", warning.Reason)
		}
		startupLines, err := pack.StartupSummary(resolved, loadable, warnings)
		if err != nil {
			slog.Error("pack startup summary", "err", err)
			os.Exit(1)
		}
		for _, line := range startupLines {
			slog.Info("[vanblog]", "line", line)
		}
		if packRuntimeDir != "" {
			staging = filepath.Join(packRuntimeDir, "pb_hooks")
		}
		if err := pack.StageHooks(coreHooksDir, loadable, staging); err != nil {
			slog.Error("stage hooks", "err", err)
			os.Exit(1)
		}

		// Preflight: syntax-check staged hooks BEFORE jsvm loads them —
		// PHP-style report (file/line/snippet + boot ID for crash-loop
		// correlation) instead of a Go panic dump. Broken USER hooks are
		// excluded (loud degrade: site still boots; audits row lands on
		// OnServe). Broken PACK hooks stay fatal (first-party code, CI
		// should have caught it — a silently skipped invariant hook is
		// worse than downtime).
		excluded, fatal, perr := pack.Preflight(staging)
		if perr != nil {
			slog.Error("hook preflight", "err", perr)
			os.Exit(1)
		}
		if len(fatal) > 0 || len(excluded) > 0 {
			printHookReport(fatal, excluded)
		}
		if len(fatal) > 0 {
			os.Exit(1)
		}

		// Resolve and stage the user-defined JS migrations dir (if any) as "core",
		// then stage every loadable Pack's migrations/*.js into the same flat dir.
		// jsvm loads JS migrations from MigrationsDir at register time (below), so
		// staging must complete first. A missing core dir is tolerated (Pack-only).
		coreMigrationsDir := migrationsDir
		if coreMigrationsDir == "" {
			coreMigrationsDir = "pb_migrations"
			if _, err := os.Stat(coreMigrationsDir); err != nil {
				coreMigrationsDir = "/pb_migrations"
			}
		}
		stagingMigrations := filepath.Join(privateRuntimeDir, "pb_migrations")
		if packRuntimeDir != "" {
			stagingMigrations = filepath.Join(packRuntimeDir, "pb_migrations")
		}
		if err := pack.StageMigrations(coreMigrationsDir, loadable, stagingMigrations); err != nil {
			slog.Error("stage migrations", "err", err)
			os.Exit(1)
		}

		func() {
			defer func() {
				if r := recover(); r != nil {
					// jsvm panics on hook load errors that preflight's
					// parse-only check cannot see (top-level runtime
					// errors). Render a readable fatal report instead of
					// a Go panic + stack dump.
					fmt.Fprintf(os.Stderr, "\n================================================================\n")
					fmt.Fprintf(os.Stderr, "VANBLOG BOOT FAILED — hook 加载出错 (boot %s)\n", bootID)
					fmt.Fprintf(os.Stderr, "%v\n", r)
					fmt.Fprintf(os.Stderr, "修复或删除对应 .pb.js 后重启;钩子契约见 pb_hooks/examples.pb.js 头注释。\n")
					fmt.Fprintf(os.Stderr, "================================================================\n\n")
					os.Exit(1)
				}
			}()
			jsvm.MustRegister(app, jsvm.Config{
				MigrationsDir: stagingMigrations,
				HooksDir:      staging,
				// jsvm's own HooksWatch watches the STAGING copy — written once
				// at startup, never again, so it could never fire. The source-dir
				// watcher (watchHookSources, started in OnServe) owns reloads.
				// false = a hook file that passes preflight's parse but throws
				// at top-level execution panics here (fail fast, rendered as
				// the readable report above) instead of log-and-continue.
				HooksWatch:    false,
				HooksPoolSize: hooksPool,
			})
		}()

		// Loadable packs captured for OnServe schema resolution.
		loadablePacks = loadable

		restageRuntime = func() error {
			if err := pack.StageHooks(coreHooksDir, loadable, staging); err != nil {
				return fmt.Errorf("stage hooks: %w", err)
			}
			if err := pack.StageMigrations(coreMigrationsDir, loadable, stagingMigrations); err != nil {
				return fmt.Errorf("stage migrations: %w", err)
			}
			return nil
		}
		hookSources = nonMissingDirs(coreHooksDir, coreMigrationsDir)
	}

	app.OnServe().BindFunc(func(event *core.ServeEvent) error {
		// Loud-degrade bookkeeping: preflight-excluded hooks are audit-logged
		// as soon as the DB is up, so the admin sees them in the audits page
		// (the boot report on stderr is easy to miss behind a restart).
		for _, f := range pack.LastPreflightExclusions() {
			audit.OpsFailed(event.App, "hook.load.failed", f.Path, map[string]any{
				"owner":  f.Owner,
				"reason": f.Message,
				"line":   f.Line,
				"column": f.Column,
			})
			slog.Error("[hooks] excluded broken hook — site booted WITHOUT it", "file", f.Path, "line", f.Line, "col", f.Column, "err", f.Message)
		}

		// Hot hook reload: watch the SOURCE hook/migration dirs (jsvm's own
		// HooksWatch watches the staging copy, which never changes after
		// startup — structurally dead). On change: re-stage + execve restart.
		if hooksWatch && restageRuntime != nil {
			watchHookSources(app, hookSources, restageRuntime)
		}

		// pprof endpoints for memory/goroutine profiling (dev/debug only).
		// Mounted under /debug/pprof/* — not behind admin auth, but only
		// reachable from localhost (Caddy doesn't proxy /debug/*).
		event.Router.GET("/debug/pprof/{key}", func(e *core.RequestEvent) error {
			pprof.Index(e.Response, e.Request)
			return nil
		})
		event.Router.GET("/debug/pprof/cmdline", func(e *core.RequestEvent) error {
			pprof.Cmdline(e.Response, e.Request)
			return nil
		})
		event.Router.GET("/debug/pprof/profile", func(e *core.RequestEvent) error {
			pprof.Profile(e.Response, e.Request)
			return nil
		})
		event.Router.GET("/debug/pprof/symbol", func(e *core.RequestEvent) error {
			pprof.Symbol(e.Response, e.Request)
			return nil
		})
		event.Router.GET("/debug/pprof/trace", func(e *core.RequestEvent) error {
			pprof.Trace(e.Response, e.Request)
			return nil
		})

		// Concurrency limiter: cap concurrent requests at the hooksPool size.
		// PB jsvm's pool overflows by creating one-off goja.Runtimes (~44MB
		// each, never returned) when all pool slots are busy. Capping
		// concurrent requests below the pool size ensures the pool never
		// overflows, preventing heap exhaustion under load.
		//
		// Scope (2026-09-29): only requests that can execute JS hooks need
		// gating — /api/collections/* + /api/files/* record APIs and any
		// user routerAdd route. Go-managed routes (internal/*) never enter
		// the jsvm pool and are exempt so they stay available while the
		// gate is saturated. /api/realtime (SSE) is exempt because a
		// long-lived connection would permanently hold a slot.
		//
		// Known limitation (accepted): a user routerAdd route sharing an
		// exempt prefix (e.g. custom /api/vanblog/* handler) bypasses the
		// gate too — pathological; hooks live in pb_hooks and use pb's own
		// APIs, not custom routes.
		if hooksPool <= 0 {
			slog.Warn("[vanblog] non-positive hooksPool coerced to default", "requested", hooksPool, "effective", 64)
			hooksPool = 64
		}
		hookSem := make(chan struct{}, hooksPool)
		gateExemptPrefixes := []string{
			"/api/vanblog/", "/api/hooks/",
			"/api/feed.xml", "/api/atom.xml", "/api/sitemap.xml",
			"/feed.xml", "/atom.xml", "/sitemap.xml",
			"/api/palette.css", "/api/palettes", "/api/themes",
			"/debug/",
			"/api/realtime",
		}
		event.Router.BindFunc(func(e *core.RequestEvent) error {
			path := e.Request.URL.Path
			for _, prefix := range gateExemptPrefixes {
				if strings.HasPrefix(path, prefix) {
					return e.Next()
				}
			}
			select {
			case hookSem <- struct{}{}:
				defer func() { <-hookSem }()
				return e.Next()
			default:
				// All slots busy: reject rather than overflow the VM pool.
				return e.JSON(http.StatusServiceUnavailable, map[string]string{
					"message": "server busy, retry shortly",
				})
			}
		})

		// Trace ID middleware: generates a request ID, stores it in the
		// event data store (e.Get / e.Set), and sets the X-Trace-Id
		// response header for client-side correlation.
		event.Router.BindFunc(func(e *core.RequestEvent) error {
			// Always generate server-side. We do NOT trust X-Request-ID from
			// clients — accepting external input opens log injection and
			// trace collision vectors for no benefit in a blog system.
			// Reverse proxies that need their own request ID can log it
			// independently in their access logs.
			id := traceid.Generate()
			e.Set("trace_id", id)
			e.Response.Header().Set("X-Trace-Id", id)
			return e.Next()
		})
		// Register the generated core artifact together with every Pack schema.
		// Pack schemas are ordered by name and no longer use first-wins resolution.
		var packSources []validation.NamedModelSource
		for _, p := range loadablePacks {
			if _, err := fs.Stat(p.FS, "schema.js"); err != nil {
				continue
			}
			packSources = append(packSources, validation.NamedModelSource{
				Name:   p.Name,
				Source: validation.PackSource{FS: p.FS, Name: p.Name},
			})
		}
		coreSource, err := resolveCoreSchemaSource(coreSchemaPath)
		if err != nil {
			return err
		}
		if err := validation.RegisterWithSources(app, coreSource, packSources); err != nil {
			return err
		}

		// Disable PocketBase's default browser opening behavior.
		event.InstallerFunc = nil

		return event.Next()
	})

	migratecmd.MustRegister(app, app.RootCmd, migratecmd.Config{
		TemplateLang: migratecmd.TemplateLangJS,
		Automigrate:  automigrate,
		Dir:          migrationsDir,
	})

	// Each manager registers its own pb hooks (events + routes + startup
	// init) in its constructor. Order only affects same-event Bind order;
	// no cross-manager dependency.
	// jsvm.MustRegister ran at the top of main() (before the managers
	// below), so every OnServe bind here can rely on JS hooks being loaded.
	// 演示模式守卫最先注册(VANBLOG_DEMO=1 时封禁 agent/mcp/backups/
	// migrate/routing 接管/restart/themes-reload,公开 demo 账号可玩内容
	// 但碰不到 shell 与基础设施面)。
	demo.New(app)
	// audit first among managers: untagged Request hooks observe every
	// collection (incl. Pack tables) after the write lands via e.Next().
	_ = audit.New(app)
	_ = revisions.New(app)
	_ = schema.New(app)
	// validation.RegisterWithSource is now called inside OnServe after Pack
	// resolution, so it can use Pack-provided schema.js when available.
	_ = visits.New(app)
	_ = media.New(app)
	_ = article.New(app)
	_ = admin.New(app)
	_ = commentssso.New(app)
	_ = bootstrap.New(app)
	migration.RegisterRoutes(app)
	_ = feed.New(app)
	palette.New(app)
	theme.New(app)
	pack.RegisterRoutes(app, builtinPacksDir, packsDir)
	_ = caddy.New(app)
	_ = agent.New(app)
	_ = mcp.New(app)
	_ = system.New(app)

	// seed subcommand: populate dev database with sample data
	seedCmd := &cobra.Command{
		Use:   "seed",
		Short: "Populate database with sample data for development",
		Run: func(cmd *cobra.Command, args []string) {
			count, _ := cmd.Flags().GetInt("count")
			if err := devseed.Seed(app, count); err != nil {
				fmt.Fprintf(os.Stderr, "seed: %v\n", err)
				os.Exit(1)
			}
			fmt.Println("seed: done")
			// Drain async cache-invalidation goroutines: posts writes above
			// each spawned one, and a save racing process teardown panics on
			// closed handles (recovered once as a nil deref in the wild).
			article.WaitForRevalidations(10 * time.Second)
		},
	}
	seedCmd.Flags().Int("count", 3, "number of random posts to seed (0 = site config + showcase post only)")
	app.RootCmd.AddCommand(seedCmd)

	// Pre-migration backup: before apis.Serve runs RunAllMigrations (which
	// applies any new Go core or Pack JS migrations), snapshot the data dir if
	// there are pending migrations. Best-effort disaster recovery on top of
	// PocketBase's transactional migration runner.
	app.OnBootstrap().BindFunc(func(e *core.BootstrapEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		pack.BackupBeforePendingMigrations(e.App)
		return nil
	})

	if err := app.Start(); err != nil {
		log.Fatal(err)
	}
}
