// ============================================================
// Pack + Theme lifecycle — end-to-end (hermetic, no Docker/PB/ports).
//
// Exercises the two "lifecycle management" surfaces of the platform
// in one deterministic suite:
//
//   A) Pack lifecycle — discovery → local override → metadata →
//      public route resolution (`/p/<name>`). Reuses the resolver.mjs
//      pipeline the Astro integration runs at build time.
//
//   B) Theme lifecycle — enumerate → load → serve → hot-switch →
//      LRU evict → PB poll → admin routing. Exercises the theme host
//      core (src/theme-host/core.mjs) directly with fixture dists.
//
//   C) Composition — the platform hands pack page patterns to themes;
//      a pack route (`/p/<name>`) is served through whichever theme is
//      active and survives a theme switch.
//
// Run: pnpm --filter vanblog-app test:lifecycle
//      (or: node --test app/test/lifecycle.test.mjs)
// ============================================================

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  discoverPacks,
  mergeLocalPacks,
  loadPackMetadata,
  resolvePublicPages,
} from '../integrations/packs/resolver.mjs';
import { createThemeHost, PAGE_CACHE_TAGS } from '../src/theme-host/core.mjs';

// ------------------------------------------------------------
// Hermetic fixtures
// ------------------------------------------------------------

const tempDirs = [];

function fixtureRoot(prefix) {
  const dir = mkdtempSync(join(tmpdir(), `vanblog-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup; a leftover fixture dir is harmless.
    }
  }
});

// A pack: pack.json + pages/index.astro (what resolver.mjs expects).
function writePack(root, name, identity = { name, version: '1.0.0' }) {
  const dir = join(root, name);
  mkdirSync(join(dir, 'pages'), { recursive: true });
  writeFileSync(join(dir, 'pack.json'), JSON.stringify(identity));
  writeFileSync(join(dir, 'pages', 'index.astro'), '---\n---\n');
  return dir;
}

// A theme: theme.json + dist/server/entry.mjs exporting a distinguishable
// handler that echoes its marker + the request URL.
function writeTheme(root, name, marker, themeJson = {}) {
  const dir = join(root, name);
  const dist = join(dir, 'dist', 'server');
  mkdirSync(dist, { recursive: true });
  writeFileSync(
    join(dir, 'theme.json'),
    JSON.stringify({ name, label: marker, ...themeJson })
  );
  writeFileSync(
    join(dist, 'entry.mjs'),
    [
      'export const handler = async (req, res) => {',
      "  const url = req.url || '/';",
      '  res.statusCode = 200;',
      '  res.setHeader("Content-Type", "text/html");',
      '  res.end(`<html><body>[' + marker + ']${url}</body></html>`);',
      '};',
      '',
    ].join('\n')
  );
}

// The standalone admin SSR build (a fake one that just echoes [ADMIN]).
// `root` is the ADMIN_DIST_DIR itself (e.g. /build/app/dist), so the entry
// lives at <root>/server/entry.mjs — exactly what the theme host expects.
function writeAdminDist(root) {
  const dist = join(root, 'server');
  mkdirSync(dist, { recursive: true });
  writeFileSync(
    join(dist, 'entry.mjs'),
    [
      'export const handler = async (req, res) => {',
      '  res.statusCode = 200;',
      '  res.setHeader("Content-Type", "text/html");',
      '  res.end(`<html><body>[ADMIN]${req.url || "/"}</body></html>`);',
      '};',
      '',
    ].join('\n')
  );
}

// A theme whose dist throws at import time — simulates a corrupt/broken build.
// The host must refuse to load it and stay on the current theme.
function writeBrokenTheme(root, name) {
  const dir = join(root, name);
  const dist = join(dir, 'dist', 'server');
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dir, 'theme.json'), JSON.stringify({ name }));
  writeFileSync(join(dist, 'entry.mjs'), ['throw new Error("broken dist");', ''].join('\n'));
}

// A theme whose entry.mjs exports no handler — must be rejected on load.
function writeNoHandlerTheme(root, name) {
  const dir = join(root, name);
  const dist = join(dir, 'dist', 'server');
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dir, 'theme.json'), JSON.stringify({ name }));
  writeFileSync(join(dist, 'entry.mjs'), ['export const nothing = 1;', ''].join('\n'));
}

// A standard fixture set: 3 themes (alpha/beta/gamma) + an admin build.
function themeFixtureSet() {
  const themesDir = fixtureRoot('theme');
  writeTheme(themesDir, 'alpha', 'ALPHA');
  writeTheme(themesDir, 'beta', 'BETA');
  writeTheme(themesDir, 'gamma', 'GAMMA');
  const adminDistDir = fixtureRoot('theme-admin');
  writeAdminDist(adminDistDir);
  return { themesDir, adminDistDir };
}

// Minimal IncomingMessage / ServerResponse stand-ins. The host + fixtures
// only touch url / statusCode / setHeader / end / headersSent / destroy.
function fakeReq(url) {
  return { url, headers: {} };
}

function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    headersSent: false,
    destroyed: false,
    setHeader(k, v) {
      this.headers[k] = v;
      this.headersSent = true;
    },
    end(body) {
      this.body = String(body ?? '');
    },
    destroy() {
      this.destroyed = true;
    },
  };
}

// A fake PocketBase: readActiveThemeFromPB() just needs { ok, json() }.
function mockPBFetch(activeTheme) {
  return async () => ({
    ok: true,
    json: async () => ({ items: [{ activeTheme }] }),
  });
}

// Records every page-cache purge the host asks for. Spread into
// createThemeHost options alongside `purgeCache`.
function purgeSpy() {
  const calls = [];
  return {
    calls,
    purgeCache: async (theme, tags) => {
      calls.push({ theme, tags });
    },
  };
}

// ------------------------------------------------------------
// A) Pack lifecycle
// ------------------------------------------------------------

describe('pack lifecycle', () => {
  it('discovers a builtin pack and resolves its public /p/<name> route', () => {
    const root = fixtureRoot('pack');
    writePack(root, 'bookmarks');
    const packs = discoverPacks(root);
    const metadata = loadPackMetadata(packs);
    const routes = resolvePublicPages(packs.flatMap((pack) => pack.pages));
    assert.equal(metadata[0].name, 'bookmarks');
    assert.equal(metadata[0].routes[0].pattern, '/p/bookmarks');
    assert.deepEqual(routes.map((r) => r.pattern), ['/p/bookmarks']);
  });

  it('a local override replaces the builtin pack (whole-Pack replacement)', () => {
    const builtin = fixtureRoot('pack');
    const local = fixtureRoot('pack');
    writePack(builtin, 'bookmarks');
    writePack(local, 'bookmarks', { name: 'bookmarks', version: '2.0.0' });
    const resolved = mergeLocalPacks(discoverPacks(builtin), local);
    assert.equal(resolved.length, 1);
    assert.equal(resolved[0].version, '2.0.0');
    assert.ok(resolved[0].directory.startsWith(local), 'override must win the directory');
  });

  it('a brand-new local pack is appended to the builtin set', () => {
    const builtin = fixtureRoot('pack');
    const local = fixtureRoot('pack');
    writePack(builtin, 'bookmarks');
    writePack(local, 'alpha');
    const resolved = mergeLocalPacks(discoverPacks(builtin), local);
    assert.deepEqual(
      resolved.map((p) => p.name),
      ['alpha', 'bookmarks']
    );
  });

  it('rejects a pack whose identity does not match its directory', () => {
    const root = fixtureRoot('pack');
    writePack(root, 'bookmarks', { name: 'other', version: '1.0.0' });
    assert.throws(() => discoverPacks(root), /declares name/);
  });
});

// ------------------------------------------------------------
// B) Theme lifecycle
// ------------------------------------------------------------

describe('theme lifecycle', () => {
  it('enumerates the installed themes', () => {
    const { themesDir } = themeFixtureSet();
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha' });
    assert.deepEqual(
      new Set(host.listAvailableThemes()),
      new Set(['alpha', 'beta', 'gamma'])
    );
  });

  it('loads the active theme and serves a request', async () => {
    const { themesDir } = themeFixtureSet();
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha' });
    const res = fakeRes();
    await host.handleRequest(fakeReq('/'), res);
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /\[ALPHA\]/);
  });

  it('health endpoint reports active + loaded + available', async () => {
    const { themesDir } = themeFixtureSet();
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha' });
    await host.getActiveHandler(); // ensure alpha is loaded
    const res = fakeRes();
    await host.handleRequest(fakeReq('/__theme_host_health'), res);
    const health = JSON.parse(res.body);
    assert.equal(health.ok, true);
    assert.equal(health.activeTheme, 'alpha');
    assert.ok(health.loadedThemes.includes('alpha'));
    assert.deepEqual(new Set(health.availableThemes), new Set(['alpha', 'beta', 'gamma']));
  });

  it('hot-switches the active theme and serves the new theme', async () => {
    const { themesDir } = themeFixtureSet();
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha' });
    await host.switchTheme('beta');
    const res = fakeRes();
    await host.handleRequest(fakeReq('/'), res);
    assert.match(res.body, /\[BETA\]/);
    assert.equal(host.registrySnapshot().activeTheme, 'beta');
  });

  it('refuses to switch to a missing theme — stays on the current one', async () => {
    const { themesDir } = themeFixtureSet();
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha' });
    await host.switchTheme('nope');
    assert.equal(host.registrySnapshot().activeTheme, 'alpha');
  });

  it('switching back reuses the cached handler', async () => {
    const { themesDir } = themeFixtureSet();
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha', ...purgeSpy() });
    await host.getActiveHandler();
    await host.switchTheme('beta');
    await host.switchTheme('alpha');
    const res = fakeRes();
    await host.handleRequest(fakeReq('/'), res);
    assert.match(res.body, /\[ALPHA\]/);
    // alpha + beta stay cached after the round-trip.
    assert.deepEqual(new Set(host.registrySnapshot().loaded), new Set(['alpha', 'beta']));
  });

  // --- Page cache across a theme switch ---
  //
  // Each theme caches pages in its own Astro instance. Invalidations from Go
  // (POST /api/revalidate) reach the active theme only, so a theme that
  // becomes active again must drop what it cached before it went inactive.

  it('a theme that never ran here is not purged — it has no cache', async () => {
    const { themesDir } = themeFixtureSet();
    const spy = purgeSpy();
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha', ...spy });
    await host.switchTheme('beta');
    await host.switchTheme('gamma');
    assert.deepEqual(spy.calls, []);
  });

  it('switching back to a theme that ran here purges its page cache, for every page tag', async () => {
    const { themesDir } = themeFixtureSet();
    const spy = purgeSpy();
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha', ...spy });
    await host.getActiveHandler(); // alpha ran → it has a cache
    await host.switchTheme('beta'); // first run of beta → nothing to purge
    assert.deepEqual(spy.calls, []);
    await host.switchTheme('alpha');
    assert.deepEqual(spy.calls, [{ theme: 'alpha', tags: [...PAGE_CACHE_TAGS] }]);
  });

  it('purges even after the theme was evicted: import() keeps its module alive', async () => {
    const { themesDir } = themeFixtureSet();
    const spy = purgeSpy();
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha', maxLoadedThemes: 2, ...spy });
    await host.getActiveHandler();
    await host.switchTheme('beta');
    await host.switchTheme('gamma'); // caps at 2 → alpha leaves the registry
    assert.ok(!host.registrySnapshot().loaded.includes('alpha'));
    await host.switchTheme('alpha');
    assert.deepEqual(spy.calls.map((c) => c.theme), ['alpha']);
  });

  it('the previous theme keeps serving until the purge finished', async () => {
    const { themesDir } = themeFixtureSet();
    let release;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha', purgeCache: () => pending });
    await host.getActiveHandler();
    await host.switchTheme('beta');
    let switched = false;
    const switching = host.switchTheme('alpha').then(() => {
      switched = true;
    });
    await new Promise((resolve) => setImmediate(resolve)); // purge is in flight
    assert.equal(host.registrySnapshot().activeTheme, 'beta');
    const res = fakeRes();
    await host.handleRequest(fakeReq('/'), res);
    assert.match(res.body, /\[BETA\]/, 'no request may reach alpha before its purge settled');
    assert.equal(switched, false);

    release();
    await switching;
    const after = fakeRes();
    await host.handleRequest(fakeReq('/'), after);
    assert.match(after.body, /\[ALPHA\]/);
  });

  it('a failed purge is logged and does not block the switch', async () => {
    const { themesDir } = themeFixtureSet();
    const errors = [];
    const originalError = console.error;
    console.error = (...args) => errors.push(args.join(' '));
    try {
      const host = createThemeHost({
        themesDir,
        defaultThemeName: 'alpha',
        purgeCache: async () => {
          throw new Error('POST /api/revalidate → HTTP 404');
        },
      });
      await host.getActiveHandler();
      await host.switchTheme('beta');
      await host.switchTheme('alpha');
      assert.equal(host.registrySnapshot().activeTheme, 'alpha');
      const res = fakeRes();
      await host.handleRequest(fakeReq('/'), res);
      assert.match(res.body, /\[ALPHA\]/);
    } finally {
      console.error = originalError;
    }
    assert.equal(errors.length, 1);
    assert.match(errors[0], /could not purge the page cache of 'alpha'/);
    assert.match(errors[0], /HTTP 404/);
  });

  it('without selfUrl a needed purge is reported, not attempted', async () => {
    const { themesDir } = themeFixtureSet();
    const originalFetch = globalThis.fetch;
    let fetched = 0;
    globalThis.fetch = async () => {
      fetched++;
      throw new Error('must not be called');
    };
    const errors = [];
    const originalError = console.error;
    console.error = (...args) => errors.push(args.join(' '));
    try {
      const host = createThemeHost({ themesDir, defaultThemeName: 'alpha', fetchImpl: mockPBFetch('alpha') });
      await host.getActiveHandler();
      await host.switchTheme('beta');
      await host.switchTheme('alpha');
    } finally {
      globalThis.fetch = originalFetch;
      console.error = originalError;
    }
    assert.equal(fetched, 0, 'no network from a host that was not given its own address');
    assert.match(errors[0] ?? '', /selfUrl is not configured/);
  });

  it('a purge request reaches the theme named in the header — loopback only', async () => {
    const { themesDir } = themeFixtureSet();
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha', ...purgeSpy() });
    await host.switchTheme('beta');
    await host.switchTheme('alpha'); // alpha active, both loaded

    const targeted = fakeRes();
    await host.handleRequest(
      { url: '/api/revalidate', method: 'POST', headers: { 'x-vanblog-theme': 'beta' } },
      targeted
    );
    assert.match(targeted.body, /\[BETA\]\/api\/revalidate/);

    // Through Caddy (X-Forwarded-For present) the header is ignored.
    const external = fakeRes();
    await host.handleRequest(
      { url: '/api/revalidate', method: 'POST', headers: { 'x-vanblog-theme': 'beta', 'x-forwarded-for': '203.0.113.9' } },
      external
    );
    assert.match(external.body, /\[ALPHA\]\/api\/revalidate/);

    // An unknown target, or another path, is an ordinary request.
    for (const req of [
      { url: '/api/revalidate', method: 'POST', headers: { 'x-vanblog-theme': 'nope' } },
      { url: '/', headers: { 'x-vanblog-theme': 'beta' } },
    ]) {
      const res = fakeRes();
      await host.handleRequest(req, res);
      assert.match(res.body, /\[ALPHA\]/);
    }
  });

  it('every tag the shared routeRules can attach is purged', () => {
    const source = readFileSync(new URL('../../themes/shared-config.mjs', import.meta.url), 'utf8');
    const tags = new Set(
      [...source.matchAll(/tags:\s*\[([^\]]*)\]/g)]
        .flatMap((match) => match[1].split(','))
        .map((tag) => tag.trim().replace(/['"]/g, ''))
        .filter(Boolean)
    );
    assert.ok(tags.size > 0, 'no tags found in themes/shared-config.mjs — did the routeRules move?');
    for (const tag of tags) {
      assert.ok(PAGE_CACHE_TAGS.includes(tag), `routeRules tag "${tag}" survives a theme switch`);
    }
  });

  it('LRU eviction caps the number of loaded handlers', async () => {
    const { themesDir } = themeFixtureSet();
    writeTheme(themesDir, 'delta', 'DELTA'); // 4th theme forces an eviction
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha', maxLoadedThemes: 3 });
    for (const name of ['beta', 'gamma', 'delta']) {
      await host.switchTheme(name);
    }
    const snap = host.registrySnapshot();
    assert.equal(snap.activeTheme, 'delta');
    assert.ok(snap.loaded.length <= 3, `loaded=${snap.loaded.join(',')} exceeded cap 3`);
    assert.ok(snap.loaded.includes('delta'), 'active theme must stay loaded');
  });

  it('PB poll hot-swaps the active theme', async () => {
    const { themesDir } = themeFixtureSet();
    const host = createThemeHost({
      themesDir,
      defaultThemeName: 'alpha',
      fetchImpl: mockPBFetch('gamma'),
    });
    await host.pollSiteChanges();
    assert.equal(host.registrySnapshot().activeTheme, 'gamma');
    const res = fakeRes();
    await host.handleRequest(fakeReq('/'), res);
    assert.match(res.body, /\[GAMMA\]/);
  });

  it('bootstrap adopts PB active theme and falls back to default when unavailable', async () => {
    const { themesDir } = themeFixtureSet();
    const withPB = createThemeHost({
      themesDir,
      defaultThemeName: 'alpha',
      fetchImpl: mockPBFetch('gamma'),
    });
    await withPB.bootstrapActiveTheme();
    assert.equal(withPB.registrySnapshot().activeTheme, 'gamma');

    const noPB = createThemeHost({
      themesDir,
      defaultThemeName: 'alpha',
      fetchImpl: async () => ({ ok: false, json: async () => ({}) }),
    });
    await noPB.bootstrapActiveTheme();
    assert.equal(noPB.registrySnapshot().activeTheme, 'alpha');
  });

  it('admin paths route to the admin SSR handler', async () => {
    const { themesDir, adminDistDir } = themeFixtureSet();
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha', adminDistDir });
    for (const path of ['/admin', '/admin/site', '/login', '/setup']) {
      const res = fakeRes();
      await host.handleRequest(fakeReq(path), res);
      assert.match(res.body, /\[ADMIN\]/, `${path} should be served by the admin SSR`);
    }
  });

  it('falls through to the theme when the admin build is missing', async () => {
    const { themesDir } = themeFixtureSet();
    const host = createThemeHost({
      themesDir,
      defaultThemeName: 'alpha',
      adminDistDir: join(themesDir, 'no-such-admin'),
    });
    const res = fakeRes();
    await host.handleRequest(fakeReq('/admin'), res);
    assert.match(res.body, /\[ALPHA\]\/admin/);
  });

  it('non-admin page requests go to the active theme', async () => {
    const { themesDir, adminDistDir } = themeFixtureSet();
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha', adminDistDir });
    await host.switchTheme('beta');
    const res = fakeRes();
    await host.handleRequest(fakeReq('/posts/hello'), res);
    assert.match(res.body, /\[BETA\]\/posts\/hello/);
  });

  it('strips the /themes/<name>/ mount prefix before dispatch (pages, API, query)', async () => {
    // Page URLs are root-relative (Astro base "/"); the /themes/<name>/ space
    // is normalized away so both URL spaces hit the same routes.
    const { themesDir, adminDistDir } = themeFixtureSet();
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha', adminDistDir });
    const cases = [
      ['/themes/alpha/timeline', '[ALPHA]/timeline'],
      ['/themes/alpha/api/unlock', '[ALPHA]/api/unlock'],
      ['/themes/alpha', '[ALPHA]/'],
      ['/themes/alpha/post/x?unlock=1', '[ALPHA]/post/x?unlock=1'],
      // Unknown theme name under the mount prefix still resolves to the
      // active theme (same single-active semantics as before the strip).
      ['/themes/unknown/tag/y', '[ALPHA]/tag/y'],
      // Non-prefixed requests pass through untouched.
      ['/timeline', '[ALPHA]/timeline'],
    ];
    for (const [input, expected] of cases) {
      const res = fakeRes();
      await host.handleRequest(fakeReq(input), res);
      const re = new RegExp(expected.replace(/[.*+?^${}()|[\]\\/?]/g, '\\$&'));
      assert.match(res.body, re, `${input} → ${expected}`);
    }
  });
});

// ------------------------------------------------------------
// C) Pack + theme composition
// ------------------------------------------------------------

describe('pack + theme composition', () => {
  it('a pack route is served through the active theme and survives a switch', async () => {
    const { themesDir } = themeFixtureSet();

    // Build-time: the platform resolves the pack's public route.
    const packRoot = fixtureRoot('pack');
    writePack(packRoot, 'bookmarks');
    const routes = resolvePublicPages(discoverPacks(packRoot).flatMap((pack) => pack.pages));
    assert.deepEqual(routes.map((r) => r.pattern), ['/p/bookmarks']);

    // Runtime: the active theme owns the pack route.
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha' });
    const resA = fakeRes();
    await host.handleRequest(fakeReq('/p/bookmarks'), resA);
    assert.match(resA.body, /\[ALPHA\]\/p\/bookmarks/, 'pack route served by alpha');

    // A theme switch must not break the pack route.
    await host.switchTheme('beta');
    const resB = fakeRes();
    await host.handleRequest(fakeReq('/p/bookmarks'), resB);
    assert.match(resB.body, /\[BETA\]\/p\/bookmarks/, 'pack route survives switch to beta');
  });
});

// ------------------------------------------------------------
// D) Theme degradation / edge cases
// ------------------------------------------------------------

describe('theme degradation edge cases', () => {
  it('a corrupt dist that throws at import is refused — stays on current theme', async () => {
    const { themesDir } = themeFixtureSet();
    writeBrokenTheme(themesDir, 'broken');
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha' });

    // loadTheme rejects on the broken import.
    await assert.rejects(() => host.loadTheme('broken'), /broken dist/);

    // switchTheme refuses and keeps the current theme.
    await host.switchTheme('broken');
    assert.equal(host.registrySnapshot().activeTheme, 'alpha');
    assert.ok(!host.registrySnapshot().loaded.includes('broken'));
  });

  it('a theme with no handler export is refused on switch', async () => {
    const { themesDir } = themeFixtureSet();
    writeNoHandlerTheme(themesDir, 'nohandler');
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha' });
    await host.switchTheme('nohandler');
    assert.equal(host.registrySnapshot().activeTheme, 'alpha');
  });

  it('declared vanblogCompatibility major mismatch refuses the load', async () => {
    const { themesDir } = themeFixtureSet();
    writeTheme(themesDir, 'future', 'FUTURE', { vanblogCompatibility: '^99' });
    writeTheme(themesDir, 'previous', 'PREVIOUS', { vanblogCompatibility: '^1' });
    writeTheme(themesDir, 'matching', 'MATCH', { vanblogCompatibility: '^2' });
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha' });

    await assert.rejects(() => host.loadTheme('future'), /vanblogCompatibility/);
    await host.switchTheme('future');
    assert.equal(host.registrySnapshot().activeTheme, 'alpha', 'must stay on current theme');

    // A theme built for the previous contract generation (Astro 6) is refused the same way.
    await assert.rejects(() => host.loadTheme('previous'), /vanblogCompatibility/);

    // A matching declaration (and an absent one) still loads.
    await host.switchTheme('matching');
    assert.equal(host.registrySnapshot().activeTheme, 'matching');
  });

  it('an unparsable vanblogCompatibility fails closed', async () => {
    const { themesDir } = themeFixtureSet();
    writeTheme(themesDir, 'typo', 'TYPO', { vanblogCompatibility: 'one-point-oh' });
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha' });
    await assert.rejects(() => host.loadTheme('typo'), /vanblogCompatibility/);
  });

  it('invalid theme.json falls back to {name} metadata without blocking load', async () => {
    const { themesDir } = themeFixtureSet();
    const dir = join(themesDir, 'badjson');
    const dist = join(dir, 'dist', 'server');
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dir, 'theme.json'), '{ not valid json'); // ← malformed
    writeFileSync(
      join(dist, 'entry.mjs'),
      [
        'export const handler = async (req, res) => {',
        '  res.statusCode = 200;',
        '  res.setHeader("Content-Type", "text/html");',
        '  res.end("<html><body>[BADJSON]</body></html>");',
        '};',
        '',
      ].join('\n')
    );

    const host = createThemeHost({ themesDir, defaultThemeName: 'badjson' });
    const loaded = await host.loadTheme('badjson');
    // JSON.parse failed → metadata falls back to { name }.
    assert.deepEqual(loaded.themeJson, { name: 'badjson' });
    // The theme is still fully loadable and servable.
    const res = fakeRes();
    await host.handleRequest(fakeReq('/'), res);
    assert.match(res.body, /\[BADJSON\]/);
  });

  it('a handler that throws returns 500 and the host keeps serving afterwards', async () => {
    const { themesDir } = themeFixtureSet();
    const dir = join(themesDir, 'explode');
    const dist = join(dir, 'dist', 'server');
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dir, 'theme.json'), JSON.stringify({ name: 'explode' }));
    writeFileSync(
      join(dist, 'entry.mjs'),
      ['export const handler = async () => { throw new Error("boom"); };', ''].join('\n')
    );

    const host = createThemeHost({ themesDir, defaultThemeName: 'explode' });
    const res = fakeRes();
    await host.handleRequest(fakeReq('/'), res);
    assert.equal(res.statusCode, 500);
    assert.match(res.body, /theme host error/);

    // Host stays alive — health still answers.
    const health = fakeRes();
    await host.handleRequest(fakeReq('/__theme_host_health'), health);
    assert.equal(JSON.parse(health.body).ok, true);
    assert.equal(JSON.parse(health.body).activeTheme, 'explode');
  });

  it('a missing theme.json still loads (metadata defaults to {name})', async () => {
    const { themesDir } = themeFixtureSet();
    const dir = join(themesDir, 'nometa');
    const dist = join(dir, 'dist', 'server');
    mkdirSync(dist, { recursive: true });
    // No theme.json written at all.
    writeFileSync(
      join(dist, 'entry.mjs'),
      [
        'export const handler = async (req, res) => {',
        '  res.statusCode = 200;',
        '  res.end("ok");',
        '};',
        '',
      ].join('\n')
    );
    const host = createThemeHost({ themesDir, defaultThemeName: 'nometa' });
    const loaded = await host.loadTheme('nometa');
    assert.deepEqual(loaded.themeJson, { name: 'nometa' });
  });

  it('throttles repeated PB poll failures to a single warn (no log spam)', async () => {
    const { themesDir } = themeFixtureSet();
    const failingFetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    const host = createThemeHost({ themesDir, defaultThemeName: 'alpha', fetchImpl: failingFetch });

    const warns = [];
    const origWarn = console.warn;
    console.warn = (...args) => warns.push(args.join(' '));
    try {
      await host.pollSiteChanges(); // 1st failure → warns immediately
      await host.pollSiteChanges(); // within the 30s window → throttled
      await host.pollSiteChanges(); // still within the window → no warn
    } finally {
      console.warn = origWarn;
    }
    assert.equal(warns.length, 1, `expected exactly 1 throttled warn, got ${warns.length}: ${warns}`);
    assert.match(warns[0], /PB poll failed/);
  });
});
