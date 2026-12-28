// 回归测试：根治 H1 全站 React #418 水合竞态
//   1. packs/online/frontend/online.js 绝不往 <astro-island> 内部的 <footer> appendChild
//   2. AuthorCard / SocialIcon / Reward 不在 useState 初始值读 document（避免暗色 #418）
//      且监听真正派发 darkmodechange 的 document.documentElement（非冒泡事件）
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const ONLINE_JS_PATH = resolve(REPO_ROOT, 'packs/online/frontend/online.js');
const ONLINE_JS_SRC = readFileSync(ONLINE_JS_PATH, 'utf8');

interface MockEl {
  tagName: string;
  id: string;
  className: string;
  textContent: string;
  children: MockEl[];
  afterSiblings: MockEl[];
  parentIsland: MockEl | null;
  appendChild(child: MockEl): MockEl;
  closest(sel: string): MockEl | null;
  insertAdjacentElement(pos: string, child: MockEl): MockEl;
}

function makeEl(tagName: string, parentIsland: MockEl | null = null): MockEl {
  const el: MockEl = {
    tagName,
    id: '',
    className: '',
    textContent: '',
    children: [],
    afterSiblings: [],
    parentIsland,
    appendChild(child: MockEl) {
      el.children.push(child);
      return child;
    },
    closest(sel: string) {
      if (sel === 'astro-island') return el.parentIsland;
      return null;
    },
    insertAdjacentElement(pos: string, child: MockEl) {
      if (pos === 'afterend') el.afterSiblings.push(child);
      return child;
    },
  };
  return el;
}

async function runOnlineScript(opts: {
  footerInIsland: boolean;
  existingMount?: MockEl | null;
  fetchImpl: () => Promise<unknown>;
}) {
  const island = opts.footerInIsland ? makeEl('astro-island') : null;
  const footer = makeEl('footer', island);
  const byId = new Map<string, MockEl>();
  if (opts.existingMount) byId.set(opts.existingMount.id, opts.existingMount);

  const storage = new Map<string, string>();
  let intervalMs = 0;

  const sandbox = {
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, String(v)),
    },
    crypto: { randomUUID: () => 'test-uuid-1234' },
    document: {
      readyState: 'complete',
      getElementById: (id: string) => byId.get(id) ?? null,
      querySelector: (sel: string) => (sel === 'footer' ? footer : null),
      createElement: (tag: string) => {
        const created = makeEl(tag);
        const proxy: MockEl = new Proxy(created, {
          set(target, prop, value) {
            (target as any)[prop] = value;
            if (prop === 'id' && value) byId.set(String(value), proxy);
            return true;
          },
        });
        return proxy;
      },
      addEventListener: () => {},
    },
    fetch: opts.fetchImpl,
    setInterval: (_fn: unknown, ms: number) => {
      intervalMs = ms;
      return 1;
    },
    encodeURIComponent,
  };

  vm.runInNewContext(ONLINE_JS_SRC, sandbox, { filename: 'online.js' });
  // 等 async call() 的 microtask 全部落定
  await new Promise((r) => setTimeout(r, 10));

  return { island, footer, byId, intervalMs };
}

test('packs/online: <footer> 位于 <astro-island> 内时挂载到 island 之后，不篡改 React 子树', async () => {
  const { island, footer, byId, intervalMs } = await runOnlineScript({
    footerInIsland: true,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ online: 7 }),
    }),
  });

  assert.equal(intervalMs, 30_000);
  assert.equal(footer.children.length, 0, '绝不能往 <astro-island> 内部的 <footer> appendChild');
  assert.equal(island!.afterSiblings.length, 1, '应紧跟 <astro-island> 之后挂载 #pack-online');
  const mounted = byId.get('pack-online');
  assert.ok(mounted, '应创建 #pack-online');
  assert.equal(mounted, island!.afterSiblings[0]);
  assert.match(mounted.className, /text-center/);
  assert.equal(mounted.children[0]?.textContent, '👀 当前在线 7');
});

test('packs/online: 静态 <footer>（如 themes/base）无 <astro-island> 时仍追加到 <footer> 内', async () => {
  const { footer, byId } = await runOnlineScript({
    footerInIsland: false,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ online: 3 }),
    }),
  });

  assert.equal(footer.children.length, 1);
  assert.equal(footer.children[0], byId.get('pack-online'));
  assert.equal(footer.children[0].children[0]?.textContent, '👀 当前在线 3');
});

test('packs/online: 失败态（HTTP 500 / 网络异常 / 非法响应）静默降级不抛错且不污染 DOM', async () => {
  const r500 = await runOnlineScript({
    footerInIsland: true,
    fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }),
  });
  assert.equal(r500.island!.afterSiblings.length, 0);
  assert.equal(r500.footer.children.length, 0);

  const rNet = await runOnlineScript({
    footerInIsland: true,
    fetchImpl: async () => {
      throw new Error('ECONNRESET');
    },
  });
  assert.equal(rNet.island!.afterSiblings.length, 0);
  assert.equal(rNet.footer.children.length, 0);

  const rBadPayload = await runOnlineScript({
    footerInIsland: true,
    fetchImpl: async () => ({ ok: true, json: async () => ({ online: 'NaN' }) }),
  });
  assert.equal(rBadPayload.island!.afterSiblings.length, 0);
});

test('暗色桥接组件（AuthorCard / SocialIcon / Reward）不触发水合分叉且监听 documentElement', () => {
  for (const rel of [
    'themes/vanblog/src/vendor/AuthorCard.tsx',
    'themes/vanblog/src/vendor/SocialIcon.tsx',
    'themes/vanblog/src/vendor/Reward.tsx',
  ]) {
    const src = readFileSync(resolve(REPO_ROOT, rel), 'utf8');
    assert.doesNotMatch(
      src,
      /useState\(\s*typeof\s+document\b/,
      `${rel} 不得在 useState 初始值读 document（暗色下触发 React #418）`,
    );
    assert.doesNotMatch(
      src,
      /(?<!documentElement\.)document\.addEventListener\(\s*["']darkmodechange["']/,
      `${rel} 必须监听 document.documentElement（darkmodechange 不冒泡）`,
    );
    assert.match(
      src,
      /document\.documentElement\.addEventListener\(\s*["']darkmodechange["']/,
      `${rel} 应监听 document.documentElement 的 darkmodechange`,
    );
  }
});
