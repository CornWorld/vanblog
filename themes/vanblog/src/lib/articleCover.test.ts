// 上游 3a94e2a0 文章题头图工具(vendor/articleCover.ts)的回归测试。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  articleShareImageMeta,
  normalizeArticleCover,
  resolveArticleCoverUrl,
} from '../vendor/articleCoverUtils.ts';

test('normalizeArticleCover: 裁剪空白、空串与 null/undefined 返回 undefined', () => {
  assert.equal(normalizeArticleCover(undefined), undefined);
  assert.equal(normalizeArticleCover(null), undefined);
  assert.equal(normalizeArticleCover(''), undefined);
  assert.equal(normalizeArticleCover('   \t\n '), undefined);
  assert.equal(
    normalizeArticleCover('  https://cdn.example.com/cover.png  '),
    'https://cdn.example.com/cover.png',
  );
});

test('resolveArticleCoverUrl: 绝对 URL / data URI 原样返回,相对路径拼 baseUrl', () => {
  assert.equal(
    resolveArticleCoverUrl('https://cdn.example.com/a.webp', 'https://blog.example.com'),
    'https://cdn.example.com/a.webp',
  );
  assert.equal(
    resolveArticleCoverUrl('data:image/png;base64,AAAA', 'https://blog.example.com'),
    'data:image/png;base64,AAAA',
  );
  assert.equal(
    resolveArticleCoverUrl('/api/files/media/cover.png', 'https://blog.example.com'),
    'https://blog.example.com/api/files/media/cover.png',
  );
  assert.equal(
    resolveArticleCoverUrl('/api/files/media/cover.png', ''),
    '/api/files/media/cover.png',
  );
});

test('articleShareImageMeta: 有图返回 og/twitter 三项,无图返回空数组', () => {
  assert.deepEqual(articleShareImageMeta('', 'https://blog.example.com'), []);
  assert.deepEqual(articleShareImageMeta('/img/cover.jpg', 'https://blog.example.com'), [
    { property: 'og:image', content: 'https://blog.example.com/img/cover.jpg' },
    { name: 'twitter:image', content: 'https://blog.example.com/img/cover.jpg' },
    { name: 'twitter:card', content: 'summary_large_image' },
  ]);
});
