// 分场景图片兜底(上游 4bb71dc1 ResilientImage/ProfileImage)与侧栏 Headroom
// 清理(上游 bd28bd98 useStickySidebar)单元测试与源码接线守护。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { profileInitial, resolveImageCandidate } from '../vendor/resilientImageUtils.ts';

test('resolveImageCandidate: 按序取首个非空且未失败的候选 URL', () => {
  assert.equal(resolveImageCandidate(['https://a.test/1.png', 'https://a.test/2.png'], []), 'https://a.test/1.png');
  assert.equal(
    resolveImageCandidate(['https://a.test/1.png', 'https://a.test/2.png'], ['https://a.test/1.png']),
    'https://a.test/2.png',
  );
  assert.equal(
    resolveImageCandidate(['https://a.test/1.png', 'https://a.test/2.png'], [
      'https://a.test/1.png',
      'https://a.test/2.png',
    ]),
    undefined,
  );
});

test('resolveImageCandidate: 跳过空串、空白、null、undefined 并裁剪首尾空格', () => {
  assert.equal(resolveImageCandidate([undefined, null, '', '   ', '  /logo.png  ']), '/logo.png');
  assert.equal(resolveImageCandidate(['   ', undefined]), undefined);
});

test('profileInitial: 提取首字符并安全处理中文、英文大写、空白与代理对 emoji', () => {
  assert.equal(profileInitial('vanblog'), 'V');
  assert.equal(profileInitial('  corn'), 'C');
  assert.equal(profileInitial('博客作者'), '博');
  assert.equal(profileInitial('🚀火箭'), '🚀');
  assert.equal(profileInitial(''), '•');
  assert.equal(profileInitial('   '), '•');
  assert.equal(profileInitial(undefined), '•');
});

test('源码接线: ArticleCover/AuthorCard/LinkCard 走分场景兜底,侧栏走 useStickySidebar', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

  const coverSrc = read('../vendor/ArticleCover.tsx');
  assert.match(coverSrc, /<ResilientImage\b[\s\S]*fallback=\{null\}/);

  const authorSrc = read('../vendor/AuthorCard.tsx');
  assert.match(authorSrc, /<ProfileImage\b/);
  assert.match(authorSrc, /useStickySidebar\("author-card"/);
  assert.doesNotMatch(authorSrc, /new Headroom/);

  const linkSrc = read('../vendor/LinkCard.tsx');
  assert.match(linkSrc, /<ProfileImage\b/);

  const tocSrc = read('../vendor/MarkdownTocBar.tsx');
  assert.match(tocSrc, /useStickySidebar\("toc-card"/);
  assert.doesNotMatch(tocSrc, /new Headroom/);

  const navSrc = read('../vendor/NavBar.tsx');
  assert.match(navSrc, /try\s*\{\s*headroom\?\.destroy\(\)/);
});
