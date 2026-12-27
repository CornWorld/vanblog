// CORN-17 #58: 解锁 cookie Path 对齐与属性解析回归测试。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  parseSetCookieMeta,
  resolveUnlockCookiePath,
  sanitizeBasePath,
} from './unlockCookie.ts';

test('resolveUnlockCookiePath: 以 record ID 访问带自定义 slug 的文章时对齐 pagePath', () => {
  // 读者打开 /post/rec123，UnLockCard 传给 /api/unlock 的是规范 slug "my-slug"
  assert.equal(
    resolveUnlockCookiePath('', 'my-slug', '/post/rec123'),
    '/post/rec123',
  );
  // 挂载在 /themes/vanblog 下同理
  assert.equal(
    resolveUnlockCookiePath('/themes/vanblog', 'my-slug', '/themes/vanblog/post/rec123'),
    '/themes/vanblog/post/rec123',
  );
});

test('resolveUnlockCookiePath: 缺失或非法 pagePath 时回落到编码后的 /post/<id>', () => {
  assert.equal(resolveUnlockCookiePath('', '/hello-world'), '/post/hello-world');
  assert.equal(
    resolveUnlockCookiePath('', '中文标题'),
    '/post/%E4%B8%AD%E6%96%87%E6%A0%87%E9%A2%98',
  );
  // 越权/非法 pagePath 被拒绝并回落
  assert.equal(
    resolveUnlockCookiePath('', 'safe-slug', '/admin/site'),
    '/post/safe-slug',
  );
  assert.equal(
    resolveUnlockCookiePath('', 'safe-slug', '/post/../admin'),
    '/post/safe-slug',
  );
  assert.equal(
    resolveUnlockCookiePath('', 'safe-slug', '/post/a; Path=/'),
    '/post/safe-slug',
  );
});

test('resolveUnlockCookiePath: 非 ASCII pagePath 自动 percent-encode', () => {
  assert.equal(
    resolveUnlockCookiePath('', '中文', '/post/中文'),
    '/post/%E4%B8%AD%E6%96%87',
  );
});

test('sanitizeBasePath: 仅接受合法主题挂载前缀', () => {
  assert.equal(sanitizeBasePath('/themes/vanblog'), '/themes/vanblog');
  assert.equal(sanitizeBasePath('/themes/my-theme/'), '/themes/my-theme');
  assert.equal(sanitizeBasePath('/themes/../admin'), '');
  assert.equal(sanitizeBasePath('https://evil.example'), '');
});

test('parseSetCookieMeta: 保留 Go 下发的 Max-Age 与 Secure 标志', () => {
  const parsed = parseSetCookieMeta(
    'vb-unlock-rec1=1234.abcd; Path=/post/rec1; Max-Age=259200; HttpOnly; Secure; SameSite=Lax',
  );
  assert.deepEqual(parsed, {
    name: 'vb-unlock-rec1',
    value: '1234.abcd',
    maxAge: 259200,
    secure: true,
  });

  const fallback = parseSetCookieMeta('vb-unlock-rec2=tok; Path=/post/rec2; HttpOnly');
  assert.deepEqual(fallback, {
    name: 'vb-unlock-rec2',
    value: 'tok',
    maxAge: 86400 * 7,
    secure: false,
  });
});
