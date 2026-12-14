import assert from 'node:assert/strict';
import { test } from 'node:test';

import { selectRelatedPosts } from './relatedPosts.ts';

test('selectRelatedPosts: 按共享标签(+3)与同分类(+2)计分,同分按创建时间倒序', () => {
  const current = { id: 'cur', category: 'cat-go', tags: ['t-pb', 't-astro'] };
  const candidates = [
    { id: 'cur', title: '自身', category: 'cat-go', tags: ['t-pb', 't-astro'], created: '2026-12-10T00:00:00Z' },
    { id: 'cat-only-old', title: '同分类旧文', category: 'cat-go', tags: [], created: '2026-10-01T00:00:00Z' },
    { id: 'cat-only-new', title: '同分类新文', category: 'cat-go', tags: [], created: '2026-12-01T00:00:00Z' },
    { id: 'one-tag', title: '单标签命中', category: 'cat-other', tags: ['t-pb'], created: '2026-11-01T00:00:00Z' },
    { id: 'both-tags', title: '双标签+同分类', category: 'cat-go', tags: ['t-pb', 't-astro'], created: '2026-09-01T00:00:00Z' },
    { id: 'unrelated', title: '无关文章', category: 'cat-life', tags: ['t-food'], created: '2026-12-12T00:00:00Z' },
  ];

  const got = selectRelatedPosts(current, candidates, 4);
  assert.deepEqual(
    got.map((x) => [x.id, x.score]),
    [
      ['both-tags', 8],
      ['one-tag', 3],
      ['cat-only-new', 2],
      ['cat-only-old', 2],
    ],
  );
});

test('selectRelatedPosts: 严格排除私密、加密、草稿与已删文章', () => {
  const current = { id: 'cur', category: 'cat-go', tags: ['t-pb'] };
  const candidates = [
    { id: 'priv', title: '私密', category: 'cat-go', tags: ['t-pb'], private: true },
    { id: 'lock1', title: '加密1', category: 'cat-go', tags: ['t-pb'], hasPassword: true },
    { id: 'lock2', title: '加密2', category: 'cat-go', tags: ['t-pb'], password: 'pw' },
    { id: 'draft', title: '草稿', category: 'cat-go', tags: ['t-pb'], status: 'draft' },
    { id: 'del', title: '已删', category: 'cat-go', tags: ['t-pb'], deleted: true },
    { id: 'pub', title: '公开', category: 'cat-go', tags: ['t-pb'], status: 'published' },
  ];

  const got = selectRelatedPosts(current, candidates, 4);
  assert.deepEqual(got.map((x) => x.id), ['pub']);
});

test('selectRelatedPosts: 无分类无标签时返回空列表', () => {
  const got = selectRelatedPosts({ id: 'cur', category: '', tags: [] }, [
    { id: 'a', title: 'A', category: 'c', tags: ['t'] },
  ]);
  assert.deepEqual(got, []);
});
