// End-to-end regression test for Astro cache + revalidate.ts + outage resilience.
//
// Public-page caching and /api/revalidate live in the THEMES (admin is its own
// standalone SSR app in app/, served via the theme host). This test builds the
// `base` theme, fronts it with an in-process mock PocketBase HTTP server (so
// healthy vs outage paths are both deterministic), and exercises the full cache
// lifecycle via plain HTTP.
//
// Run: node --test app/test/cache-e2e.test.mjs
// (the test builds themes/base itself)
//
// What this guards against:
// - Astro cache provider not configured → X-Astro-Cache header missing
// - revalidate.ts silently no-op'ing (cache.invalidate broken / not called)
// - External requests (X-Forwarded-For) bypassing the internal-only guard
// - Empty body or missing fields returning wrong status
// - Control-plane paths (/admin) never being cached
// - 404 article pages never entering memoryCache (LRU DoS / admin preview block)
// - PB outage degraded shells (/ and /archive) never entering memoryCache (no
//   5-minute empty shell lingering after PB recovers)

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const THEME_DIR = join(REPO_ROOT, "themes", "base");
const HOST = "127.0.0.1";
const PORT = 4399; // avoid clashing with dev :4321
const BASE = `http://${HOST}:${PORT}`;

const MOCK_SITE = {
  id: "site1",
  siteName: "Mock Vanblog",
  siteDesc: "cache e2e",
  activeTheme: "base",
  displayOptions: {},
  updated: "2026-12-26 10:00:00.000Z",
};

const MOCK_POST = {
  id: "post1",
  title: "Hello Cache",
  content: "# Hello Cache\n\nCached body.",
  status: "published",
  deleted: false,
  private: false,
  hasPassword: false,
  created: "2026-12-26 10:00:00.000Z",
  updated: "",
};

function startMockPB() {
  let down = false;
  const server = createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    res.setHeader("Content-Type", "application/json");
    if (down) {
      res.statusCode = 503;
      res.end(JSON.stringify({ code: 503, message: "mock pb outage" }));
      return;
    }
    if (url.pathname === "/api/collections/site/records") {
      res.end(JSON.stringify({ page: 1, perPage: 1, totalItems: 1, totalPages: 1, items: [MOCK_SITE] }));
      return;
    }
    if (url.pathname === "/api/collections/posts/records") {
      const filter = url.searchParams.get("filter") || "";
      if (filter.includes("pathname=") && !filter.includes("hello-cache")) {
        res.end(JSON.stringify({ page: 1, perPage: 10, totalItems: 0, totalPages: 0, items: [] }));
        return;
      }
      res.end(JSON.stringify({ page: 1, perPage: 10, totalItems: 1, totalPages: 1, items: [MOCK_POST] }));
      return;
    }
    if (url.pathname === `/api/collections/posts/records/${MOCK_POST.id}`) {
      res.end(JSON.stringify(MOCK_POST));
      return;
    }
    if (url.pathname === "/api/palettes") {
      res.end(JSON.stringify({ palettes: [] }));
      return;
    }
    if (url.pathname === "/api/vanblog/packs/frontend") {
      res.end(JSON.stringify({ packs: [], contributions: [] }));
      return;
    }
    if (url.pathname.startsWith("/api/vanblog/theme-settings/")) {
      res.end(JSON.stringify({ values: {} }));
      return;
    }
    if (url.pathname === "/api/vanblog/setup/status") {
      res.end(JSON.stringify({ bootstrap: false }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ code: 404, message: "not found" }));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, HOST, () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        url: `http://${HOST}:${port}`,
        setDown(v) {
          down = v;
        },
        close() {
          return new Promise((r) => server.close(() => r()));
        },
      });
    });
  });
}

// Build the base theme. Admin no longer compiles into themes, so this is the
// standalone public site the cache rules apply to.
function buildTheme() {
  const r = spawnSync(
    "pnpm",
    ["--filter", "@vanblog/theme-base", "build"],
    {
      cwd: REPO_ROOT,
      encoding: "utf8",
      env: { ...process.env, VANBLOG_THEME_NAME: "base" },
    }
  );
  if (r.status !== 0) {
    throw new Error(`theme build failed (exit ${r.status}):\n${r.stdout}\n${r.stderr}`);
  }
}

/**
 * Wait until the server responds 200 on / (or timeout).
 * Astro's node adapter takes ~1-2s to bind in CI.
 */
async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok || r.status === 500) return; // 500 = pb missing, but server is up
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server at ${url} did not come up within ${timeoutMs}ms`);
}

async function getCacheHeader(path) {
  const r = await fetch(BASE + path);
  assert.equal(r.status, 200);
  return r.headers.get("x-astro-cache") || "";
}

async function revalidate(body) {
  return fetch(BASE + "/api/revalidate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("astro cache e2e (base theme)", { timeout: 120000 }, () => {
  let server;
  let mockPB;

  before(async () => {
    mockPB = await startMockPB();
    buildTheme();
    server = spawn(
      "node",
      [join(THEME_DIR, "dist", "server", "entry.mjs")],
      {
        cwd: THEME_DIR,
        env: {
          ...process.env,
          HOST,
          PORT,
          THEME_HOST: HOST,
          THEME_PORT: String(PORT),
          PB_URL: mockPB.url,
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    // Surface server logs if the test fails — invaluable for debugging.
    server.stdout.on("data", (d) => process.stdout.write(`[astro] ${d}`));
    server.stderr.on("data", (d) => process.stderr.write(`[astro!] ${d}`));
    await waitForServer(BASE);
  });

  after(async () => {
    if (server) {
      server.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 300));
    }
    if (mockPB) {
      await mockPB.close();
    }
  });

  it("serves X-Astro-Cache: MISS then HIT on repeated home requests", async () => {
    const first = await getCacheHeader("/");
    // First request after build may be HIT if a previous test populated cache,
    // so we purge first to get a deterministic starting state.
    await revalidate({ tags: ["posts"] });
    const miss = await getCacheHeader("/");
    const hit = await getCacheHeader("/");
    assert.equal(miss, "MISS", `expected MISS after purge, got "${miss}" (first=${first})`);
    assert.equal(hit, "HIT", `expected HIT on second request, got "${hit}"`);
  });

  it("purges by tag — POST /api/revalidate {tags:['posts']} flips HIT→MISS", async () => {
    // Prime cache
    await getCacheHeader("/");
    const hit = await getCacheHeader("/");
    assert.equal(hit, "HIT");

    const r = await revalidate({ tags: ["posts"] });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.purged, true);
    assert.deepEqual(body.tags, ["posts"]);
    assert.equal(body.enabled, true, "cache must be enabled in preview mode");

    const miss = await getCacheHeader("/");
    assert.equal(miss, "MISS", "cache should be invalidated after tag purge");
  });

  it("purges by path — POST /api/revalidate {path:'/archive'}", async () => {
    await getCacheHeader("/archive");
    const hit = await getCacheHeader("/archive");
    assert.equal(hit, "HIT");

    const r = await revalidate({ path: "/archive" });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.purged, true);
    assert.equal(body.path, "/archive");

    const miss = await getCacheHeader("/archive");
    assert.equal(miss, "MISS");
  });

  it("blocks requests with X-Forwarded-For (external proxy path)", async () => {
    const r = await fetch(BASE + "/api/revalidate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "203.0.113.1",
      },
      body: JSON.stringify({ tags: ["posts"] }),
    });
    assert.equal(r.status, 403);
  });

  it("returns 400 on empty body", async () => {
    const r = await revalidate({});
    assert.equal(r.status, 400);
  });

  it("control-plane paths are not cached — /admin has no X-Astro-Cache", async () => {
    // /admin now lives in the standalone admin SSR app (served by the
    // theme host), so the theme responds via its middleware only. We only
    // assert it never reports a cache HIT (would leak personalized content).
    const r = await fetch(BASE + "/admin", { redirect: "manual" });
    const cacheHeader = r.headers.get("x-astro-cache");
    assert.equal(
      cacheHeader,
      null,
      `admin path must not be cached, got X-Astro-Cache: ${cacheHeader}`
    );
  });

  it("404 article responses are never stored in memoryCache", async () => {
    // base theme's canonical article route is /posts/[id] (in routeRules).
    // Without Astro.cache.set(false) on 404, Astro 7 memoryProvider caches
    // HTML 404 responses — enabling LRU eviction DoS and blocking admin
    // previews after an anonymous probe.
    const r1 = await fetch(BASE + "/posts/nonexistent-cache-guard");
    assert.equal(r1.status, 404);
    assert.equal(
      r1.headers.get("x-astro-cache"),
      null,
      `404 article page must not be cached, got X-Astro-Cache: ${r1.headers.get("x-astro-cache")}`
    );
    const r2 = await fetch(BASE + "/posts/nonexistent-cache-guard");
    assert.equal(r2.status, 404);
    assert.equal(
      r2.headers.get("x-astro-cache"),
      null,
      `repeated 404 must not hit cache, got X-Astro-Cache: ${r2.headers.get("x-astro-cache")}`
    );
  });

  it("redirect stub /post/[pathname] is not matched by base routeRules", async () => {
    const miss = await fetch(BASE + "/post/nonexistent-stub", { redirect: "manual" });
    assert.equal(miss.status, 404);
    assert.equal(
      miss.headers.get("x-astro-cache"),
      null,
      `/post/[pathname] 404 stub should not be cached by base routeRules, got: ${miss.headers.get("x-astro-cache")}`
    );

    const redir = await fetch(BASE + "/post/hello-cache", { redirect: "manual" });
    assert.equal(redir.status, 301);
    assert.equal(redir.headers.get("location"), `/posts/${MOCK_POST.id}`);
    assert.equal(
      redir.headers.get("x-astro-cache"),
      null,
      `/post/[pathname] 301 redirect stub should not be cached by base routeRules, got: ${redir.headers.get("x-astro-cache")}`
    );
  });

  it("caches published article /posts/[id] and invalidates by posts tag", async () => {
    await revalidate({ tags: ["posts"] });
    const r1 = await fetch(BASE + `/posts/${MOCK_POST.id}`);
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get("x-astro-cache"), "MISS");
    assert.match(await r1.text(), /Hello Cache/);

    const r2 = await fetch(BASE + `/posts/${MOCK_POST.id}`);
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get("x-astro-cache"), "HIT");

    await revalidate({ tags: ["posts"] });
    const r3 = await fetch(BASE + `/posts/${MOCK_POST.id}`);
    assert.equal(r3.status, 200);
    assert.equal(r3.headers.get("x-astro-cache"), "MISS");
  });

  it("PB outage degraded shells on / and /archive are never cached", async () => {
    await revalidate({ tags: ["posts", "home"] });
    mockPB.setDown(true);
    try {
      for (const path of ["/", "/archive"]) {
        const degraded = await fetch(BASE + path);
        assert.equal(degraded.status, 200, `${path} should degrade gracefully to 200`);
        assert.equal(
          degraded.headers.get("x-astro-cache"),
          null,
          `${path} degraded shell during PB outage must not be cached, got: ${degraded.headers.get("x-astro-cache")}`
        );
      }
    } finally {
      mockPB.setDown(false);
    }

    // Immediately after PB recovers, both pages must render fresh posts (not a
    // stale 5-minute empty shell) and resume normal MISS → HIT caching.
    for (const path of ["/", "/archive"]) {
      const recovered = await fetch(BASE + path);
      assert.equal(recovered.status, 200);
      assert.equal(recovered.headers.get("x-astro-cache"), "MISS", `${path} should be fresh MISS after recovery`);
      assert.match(await recovered.text(), /Hello Cache/, `${path} must show real posts immediately after PB recovers`);

      const hit = await fetch(BASE + path);
      assert.equal(hit.status, 200);
      assert.equal(hit.headers.get("x-astro-cache"), "HIT");
    }
  });
});
