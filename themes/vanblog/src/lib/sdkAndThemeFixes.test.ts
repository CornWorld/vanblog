// CORN-17 PR 6 回归测试：SDK (#43/#47/#48) + themes/base (#21/#22/#23/#64) + themes/vanblog (#59/#61/#62/#63)。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { createVanblogClient } from '@vanblog/sdk';
import { createServerClient, createVanblogMiddleware } from '@vanblog/sdk/server';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

function makeJwt(expOffsetSec = 3600): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ id: 'u1', type: 'auth', exp: Math.floor(Date.now() / 1000) + expOffsetSec }),
  ).toString('base64url');
  return `${header}.${payload}.sig`;
}

test('CORN-17 #47: migrate.import 发送原始 ZIP 二进制且携带 Content-Type: application/zip 与 Authorization', async () => {
  const origFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(JSON.stringify({ posts: 2, categories: 1, tags: 1, errors: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const client = createVanblogClient({ url: 'http://127.0.0.1:8090' });
    client.authStore.save('admin-jwt-token', null);

    const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    const res = await client.vanblog.migrate.import(zipBytes);

    assert.equal(res.posts, 2);
    assert.equal(capturedUrl, 'http://127.0.0.1:8090/api/vanblog/migrate/import');
    assert.equal(capturedInit?.method, 'POST');
    const headers = capturedInit?.headers as Record<string, string>;
    assert.equal(headers['Content-Type'], 'application/zip');
    assert.equal(headers.Authorization, 'admin-jwt-token');
    assert.ok(capturedInit?.body instanceof Uint8Array, 'body must stay raw binary, not JSON string');
    assert.deepEqual(Array.from(capturedInit.body), Array.from(zipBytes));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('CORN-17 #43: createServerClient 的 authRefresh 失败时清理 authStore 且不触发 unhandledRejection', async () => {
  const origFetch = globalThis.fetch;
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  globalThis.fetch = (async () => {
    return new Response(JSON.stringify({ code: 401, message: 'unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const token = makeJwt(3600);
    const cookieVal = encodeURIComponent(
      JSON.stringify({ token, record: { id: 'u1', collectionName: 'users' } }),
    );
    const client = createServerClient({
      url: 'http://127.0.0.1:8090',
      cookie: `pb_auth=${cookieVal}`,
    });

    // 等异步 authRefresh().catch(...) 完成
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(unhandled.length, 0, `unexpected unhandledRejection: ${String(unhandled[0])}`);
    assert.equal(client.authStore.isValid, false, 'failed authRefresh must clear authStore');
  } finally {
    process.off('unhandledRejection', onUnhandled);
    globalThis.fetch = origFetch;
  }
});

test('CORN-17 #48: getThemeSettings 按主题分桶缓存，切换主题后拉取失败不会泄露旧主题配置', async () => {
  const origFetch = globalThis.fetch;
  let activeTheme = 'vanblog';
  let failThemeSettingsFor: string | null = null;

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/api/collections/site/records')) {
      return new Response(
        JSON.stringify({ items: [{ id: 's1', activeTheme }], totalItems: 1, totalPages: 1 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/api/vanblog/theme-settings/')) {
      const theme = decodeURIComponent(url.split('/api/vanblog/theme-settings/')[1].split('?')[0]);
      if (failThemeSettingsFor === theme) {
        return new Response(JSON.stringify({ message: 'boom' }), { status: 500 });
      }
      return new Response(
        JSON.stringify({ theme, values: { marker: `from-${theme}` } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  try {
    const mw = createVanblogMiddleware({ pbUrl: 'http://127.0.0.1:8090' });

    const locals1: Record<string, any> = {};
    await mw(
      { request: new Request('http://example.com/'), locals: locals1, redirect: () => new Response() },
      async () => new Response('ok'),
    );
    const s1 = await locals1.getThemeSettings();
    assert.equal(s1.marker, 'from-vanblog');

    // 模拟切换 activeTheme 到 dreamcat，且此时拉取 dreamcat 配置失败
    activeTheme = 'dreamcat';
    failThemeSettingsFor = 'dreamcat';
    const locals2: Record<string, any> = {};
    await mw(
      { request: new Request('http://example.com/'), locals: locals2, redirect: () => new Response() },
      async () => new Response('ok'),
    );
    // 绕过 site 60s 缓存直接模拟已切换站点主题
    locals2.getSite = async () => ({ id: 's1', activeTheme: 'dreamcat' });
    const s2 = await locals2.getThemeSettings();
    assert.deepEqual(s2, {}, 'must not leak vanblog cached settings when dreamcat fetch fails');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('CORN-17 #21/#22/#23/#64: themes/base 关键模板契约', () => {
  const packPage = readFileSync(resolve(REPO_ROOT, 'themes/base/src/layouts/PackPage.astro'), 'utf8');
  assert.match(packPage, /<BasePackPage\b[^>]*>\s*<slot\s*\/>\s*<\/BasePackPage>/);

  const catPage = readFileSync(resolve(REPO_ROOT, 'themes/base/src/pages/categories/[id].astro'), 'utf8');
  assert.match(catPage, /category:\s*cat\.id/);
  assert.doesNotMatch(catPage, /category:\s*cat\.name/);

  const tagPage = readFileSync(resolve(REPO_ROOT, 'themes/base/src/pages/tags/[id].astro'), 'utf8');
  assert.match(tagPage, /tag:\s*tag\.id/);
  assert.doesNotMatch(tagPage, /tag:\s*tag\.name/);

  const postPage = readFileSync(resolve(REPO_ROOT, 'themes/base/src/pages/posts/[id].astro'), 'utf8');
  assert.match(postPage, /hasPassword/);
  assert.match(postPage, /已加密/);
});

test('CORN-17 #59/#61/#62/#63: themes/vanblog 页面契约', () => {
  const catPage = readFileSync(resolve(REPO_ROOT, 'themes/vanblog/src/pages/category.astro'), 'utf8');
  assert.match(catPage, /new Map</, 'category grouping must use Map to avoid prototype key collisions');

  const postPage = readFileSync(resolve(REPO_ROOT, 'themes/vanblog/src/pages/post/[id].astro'), 'utf8');
  assert.match(postPage, /hideCopyRight=\{lp\.showCopyRight === 'false'\}/);
  assert.match(postPage, /loadErrorStatus/, 'must distinguish 5xx/network errors from 404');

  const indexPage = readFileSync(resolve(REPO_ROOT, 'themes/vanblog/src/pages/index.astro'), 'utf8');
  const pagedPage = readFileSync(resolve(REPO_ROOT, 'themes/vanblog/src/pages/page/[p].astro'), 'utf8');
  assert.match(indexPage, /<PageNav\b[^>]*total=\{feed\.totalItems\}/);
  assert.match(pagedPage, /<PageNav\b[^>]*total=\{feed\.totalItems\}/);
});
