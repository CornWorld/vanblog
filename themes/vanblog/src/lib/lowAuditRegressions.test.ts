import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

import { getDefaultVanblogURL } from '../../../../sdk/src/client.ts';
import { applyPalette, buildThemeInitScript } from '../../../../sdk/src/theme.ts';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

test('CORN-17 #113: getDefaultVanblogURL returns "/" in browser so PB SDK does not produce /api/api/*', () => {
  const prevWindow = (globalThis as any).window;
  try {
    (globalThis as any).window = { location: { origin: 'https://blog.example' } };
    assert.equal(getDefaultVanblogURL(), '/');
  } finally {
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
  }
});

test('CORN-17 #128: applyPalette("system") matches buildThemeInitScript() at night on light OS (mode=auto, dark=true)', () => {
  const RealDate = Date;
  class NightDate extends RealDate {
    constructor(value?: string | number | Date) {
      super(value ?? '2026-12-28T22:00:00');
    }
    override getHours(): number {
      return 22;
    }
  }

  const classes = new Set<string>();
  const attrs = new Map<string, string>();
  const storage = new Map<string, string>([['vanblog-palette', 'github-light'], ['theme', 'light']]);

  const fakeRoot = {
    classList: {
      add: (c: string) => classes.add(c),
      toggle: (c: string, force?: boolean) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) classes.add(c);
        else classes.delete(c);
      },
      contains: (c: string) => classes.has(c),
    },
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    getAttribute: (k: string) => attrs.get(k) ?? null,
    dispatchEvent: () => true,
  };

  const prev = {
    Date: globalThis.Date,
    document: (globalThis as any).document,
    localStorage: (globalThis as any).localStorage,
    matchMedia: (globalThis as any).matchMedia,
    CustomEvent: (globalThis as any).CustomEvent,
  };
  try {
    (globalThis as any).Date = NightDate;
    (globalThis as any).document = {
      documentElement: fakeRoot,
      querySelector: () => null,
    };
    (globalThis as any).localStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, String(v)),
      removeItem: (k: string) => storage.delete(k),
    };
    (globalThis as any).matchMedia = (q: string) => ({ matches: q.includes('reduced-motion') });
    (globalThis as any).CustomEvent = class {
      type: string;
      detail: any;
      constructor(type: string, init?: { detail?: any }) {
        this.type = type;
        this.detail = init?.detail;
      }
    };

    applyPalette('system');
    const afterApply = { dark: classes.has('dark'), mode: attrs.get('data-theme-mode') };

    // Simulate reload with buildThemeInitScript()
    classes.clear();
    attrs.clear();
    const initScript = buildThemeInitScript();
    vm.runInNewContext(initScript, {
      Date: NightDate,
      localStorage: (globalThis as any).localStorage,
      matchMedia: (globalThis as any).matchMedia,
      document: (globalThis as any).document,
      navigator: { userAgent: 'Linux' },
    });
    const afterReload = { dark: classes.has('dark'), mode: attrs.get('data-theme-mode') };

    assert.deepEqual(afterApply, { dark: true, mode: 'auto' });
    assert.deepEqual(afterReload, afterApply);
  } finally {
    globalThis.Date = prev.Date;
    (globalThis as any).document = prev.document;
    (globalThis as any).localStorage = prev.localStorage;
    (globalThis as any).matchMedia = prev.matchMedia;
    (globalThis as any).CustomEvent = prev.CustomEvent;
  }
});

test('CORN-17 #133: packs/online/hooks/online.pb.js returns HTTP 500 on countRecords error instead of 200 online:0', () => {
  const hookSrc = readFileSync(resolve(REPO_ROOT, 'packs/online/hooks/online.pb.js'), 'utf8');
  let handler: ((c: any) => any) | null = null;
  vm.runInNewContext(hookSrc, {
    routerAdd: (_method: string, _path: string, fn: (c: any) => any) => {
      handler = fn;
    },
    $app: {
      countRecords: () => {
        throw new Error('db locked');
      },
    },
    $dbx: { exp: (expr: string, params: any) => ({ expr, params }) },
    Record: class {},
    console: { log: () => {}, error: () => {} },
  });
  assert.ok(handler, 'routerAdd must register GET /api/packs/online');
  let captured: { status: number; body: any } | null = null;
  (handler as (c: any) => any)({
    request: { url: { query: () => ({ get: () => '' }) } },
    json: (status: number, body: any) => {
      captured = { status, body };
      return captured;
    },
  });
  assert.equal((captured as any)?.status, 500);
  assert.equal((captured as any)?.body?.ok, false);
});

test('CORN-17 #142 & #54: live2d-companion retry re-triggers load and upsertConfig does not create duplicate row on timeout', async () => {
  const src = readFileSync(resolve(REPO_ROOT, 'packs/live2d-companion/frontend/live2d-companion.js'), 'utf8')
    .replaceAll('import.meta.url', JSON.stringify('https://blog.example/pack-static/live2d-companion/live2d-companion.js'));

  let retryHandler: (() => void) | null = null;
  let scriptAttempts = 0;
  let rootExists = false;
  let rootState = '';
  let waifuMounted = false;
  let createCalls = 0;
  let updateCalls = 0;

  const makeEl = (tag: string): any => {
    const node: any = {
      tagName: tag.toUpperCase(),
      dataset: new Proxy({}, {
        set(_t, prop, val) {
          if (prop === 'state') rootState = String(val);
          return true;
        },
        get(_t, prop) {
          return prop === 'state' ? rootState : undefined;
        },
      }),
      style: {},
      children: [] as any[],
      innerHTML: '',
      setAttribute() {},
      addEventListener(ev: string, fn: () => void) {
        if (ev === 'click') retryHandler = fn;
      },
      append(...items: any[]) {
        this.children.push(...items);
      },
      appendChild(item: any) {
        this.children.push(item);
        return item;
      },
      contains() {
        return false;
      },
      remove() {},
    };
    return node;
  };

  const sandbox: any = {
    URL,
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    fetch: async () => ({ ok: false, status: 404 }),
    location: { reload() {} },
    document: {
      readyState: 'complete',
      currentScript: { src: 'https://blog.example/pack-static/live2d-companion/live2d-companion.js' },
      querySelector: () => (rootExists ? { dataset: { state: rootState } } : null),
      getElementById: (id: string) => (id === 'waifu' && waifuMounted ? makeEl('div') : null),
      createTextNode: (t: string) => ({ nodeType: 3, textContent: t }),
      createElement: (tag: string) => {
        const el = makeEl(tag);
        if (tag === 'script') {
          return el;
        }
        return el;
      },
      head: {
        append(script: any) {
          scriptAttempts += 1;
          // First two attempts (local + cdn) fail → fallback card; next attempt (after Retry) succeeds!
          queueMicrotask(() => {
            if (scriptAttempts <= 2) {
              script.onerror?.();
            } else {
              waifuMounted = true;
              script.onload?.();
            }
          });
        },
      },
      body: {
        append() {
          rootExists = true;
        },
      },
      addEventListener() {},
    },
    window: {
      innerWidth: 1200,
      addEventListener() {},
    },
  };
  sandbox.self = sandbox;
  sandbox.window.self = sandbox;
  // Stub PB client whose getFirstListItem times out (non-404)
  sandbox.vanblog = {
    pb: {
      collection: () => ({
        getFirstListItem: async () => {
          throw new Error('network timeout');
        },
        create: async () => {
          createCalls += 1;
          return { id: 'dup' };
        },
        update: async () => {
          updateCalls += 1;
          return { id: 'orig' };
        },
      }),
    },
  };

  vm.runInNewContext(src, sandbox, { filename: 'live2d-companion.js' });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(rootState, 'fallback', 'initial failed script load must render fallback');
  assert.equal(scriptAttempts, 2);
  assert.ok(retryHandler, 'fallback card must attach retry handler');

  // #142: clicking Retry must re-invoke loadWidgetScript and reach ready state!
  (retryHandler as () => void)();
  await new Promise((r) => setTimeout(r, 250));
  assert.ok(scriptAttempts >= 3, 'Retry must actually attempt loading script again');
  assert.equal(rootState, 'ready', 'Retry must recover widget to ready state');

  // #54: saveConfig when lookup times out must reject and NEVER call create()
  await assert.rejects(
    () => sandbox.window.live2dCompanion.saveConfig({ source: 'local' }),
    /network timeout/,
  );
  assert.equal(createCalls, 0, 'timeout on lookup must not create duplicate live2d_config row');
  assert.equal(updateCalls, 0);
});

test('CORN-17 #118, #134, #136, #137: theme link encoding, wordCount consistency, homepage-only banner, and locked-post viewer', () => {
  for (const rel of [
    'themes/vanblog/src/vendor/NavBar.tsx',
    'themes/vanblog/src/vendor/PostCardTitle.tsx',
    'themes/vanblog/src/vendor/PostCardBottom.tsx',
  ]) {
    const s = readFileSync(resolve(REPO_ROOT, rel), 'utf8');
    assert.match(s, /replace\(\/\\\?\/g,\s*"%3F"\)/, `${rel} must encode ? in category/tag paths`);
    assert.match(s, /replace\(\/%\/g,\s*"%25"\)/, `${rel} must encode % before other replacements`);
  }

  for (const rel of [
    'themes/vanblog/src/pages/archive.astro',
    'themes/vanblog/src/pages/category.astro',
    'themes/vanblog/src/pages/category/[category].astro',
    'themes/vanblog/src/pages/tag/[tag].astro',
  ]) {
    const s = readFileSync(resolve(REPO_ROOT, rel), 'utf8');
    assert.match(s, /wordCount\(p\.content\)/, `${rel} must use wordCount(p.content)`);
    assert.doesNotMatch(s, /p\.content\?\.length/, `${rel} must not use UTF-16 content.length`);
  }

  const cardSrc = readFileSync(resolve(REPO_ROOT, 'themes/vanblog/src/vendor/PostCard.tsx'), 'utf8');
  const titleSrc = readFileSync(resolve(REPO_ROOT, 'themes/vanblog/src/vendor/PostCardTitle.tsx'), 'utf8');
  assert.match(cardSrc, /locked=\{lock\}/);
  assert.match(titleSrc, /shouldAddViewer=\{props\.type != "overview" && !props\.locked\}/);

  for (const rel of [
    'themes/vanblog/src/layouts/BaseLayout.astro',
    'themes/base/src/base-overrides/layouts/BaseLayout.astro',
  ]) {
    const s = readFileSync(resolve(REPO_ROOT, rel), 'utf8');
    assert.match(s, /replace\(\/\^\\\/themes\\\/\[\^\/\]\+\/,\s*''\)\s*===\s*'\/'/, `${rel} must restrict bannerUrl to homepage`);
  }
});
