// vendor/TocDrawer.tsx + tocDrawerModel.ts 回归测试(对齐上游 2b08bd42 #451/#585)。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  describeTocDrawer,
  reduceTocDrawerOpen,
  shouldShowMobileTocFab,
  tocDrawerEntries,
  TOC_DRAWER_CLOSE_LABEL,
  TOC_DRAWER_DESKTOP_MIN_WIDTH,
  TOC_DRAWER_FAB_ATTR,
  TOC_DRAWER_FAB_CLASS,
  TOC_DRAWER_OPEN_LABEL,
  TOC_DRAWER_OVERLAY_ATTR,
  TOC_DRAWER_PANEL_ATTR,
  TOC_DRAWER_PANEL_CLASS,
  TOC_DRAWER_PANEL_ID,
  TOC_DRAWER_ROOT_CLASS,
  TOC_DRAWER_TITLE,
} from '../vendor/tocDrawerModel.ts';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');

const SAMPLE_ITEMS = [
  { id: 'intro', level: 1, text: 'Intro' },
  { id: 'nested-title', level: 2, text: 'Nested Title' },
];

test('TocDrawer 可见性: 无标题隐藏悬浮钮,有标题展示并列出目录项', () => {
  assert.equal(shouldShowMobileTocFab([]), false);
  assert.equal(shouldShowMobileTocFab(undefined), false);
  assert.deepEqual(tocDrawerEntries([]), []);
  assert.deepEqual(describeTocDrawer([], true), {
    showFab: false,
    open: false,
    entries: [],
    fab: {
      tag: 'button',
      type: 'button',
      ariaLabel: TOC_DRAWER_OPEN_LABEL,
      attr: TOC_DRAWER_FAB_ATTR,
      className: TOC_DRAWER_FAB_CLASS,
    },
    panel: {
      id: TOC_DRAWER_PANEL_ID,
      role: 'dialog',
      ariaModal: true,
      ariaLabel: TOC_DRAWER_TITLE,
      attr: TOC_DRAWER_PANEL_ATTR,
      className: TOC_DRAWER_PANEL_CLASS,
    },
  });

  assert.equal(shouldShowMobileTocFab(SAMPLE_ITEMS), true);
  assert.deepEqual(
    tocDrawerEntries(SAMPLE_ITEMS).map((e) => [e.id, e.text, e.level, e.index]),
    [
      ['intro', 'Intro', 1, 0],
      ['nested-title', 'Nested Title', 2, 1],
    ],
  );
  const opened = describeTocDrawer(SAMPLE_ITEMS, true);
  assert.equal(opened.showFab, true);
  assert.equal(opened.open, true);
});

test('TocDrawer 状态机: 打开、切换、遮罩/Esc/关闭/选中标题收起', () => {
  assert.equal(reduceTocDrawerOpen(false, 'open'), true);
  assert.equal(reduceTocDrawerOpen(false, 'toggle'), true);
  assert.equal(reduceTocDrawerOpen(true, 'toggle'), false);
  assert.equal(reduceTocDrawerOpen(true, 'close'), false);
  assert.equal(reduceTocDrawerOpen(true, 'overlay'), false);
  assert.equal(reduceTocDrawerOpen(true, 'escape'), false);
  assert.equal(reduceTocDrawerOpen(true, 'select'), false);
  assert.equal(reduceTocDrawerOpen(false, 'select'), false);
});

test('TocDrawer 源码接线与样式契约: 位于 BackToTop 上方、桌面隐藏、复用 MarkdownTocBar', () => {
  const drawer = read('../vendor/TocDrawer.tsx');
  const postCard = read('../vendor/PostCard.tsx');
  const tocCss = read('../styles/vendor/toc.css');
  const backToTopCss = read('../vendor/back-to-top.module.css');

  assert.match(postCard, /import TocDrawer from "\.\/TocDrawer"/);
  assert.match(postCard, /<TocDrawer items=\{effectiveTocItems\} \/>/);
  assert.match(drawer, /<MarkdownTocBar/);
  assert.match(drawer, /onNavigate=/);
  assert.match(drawer, /role="dialog"/);
  assert.match(drawer, /data-toc-fab/);
  assert.match(drawer, /data-toc-drawer/);
  assert.match(drawer, /data-toc-drawer-overlay/);
  assert.match(drawer, /lg:hidden/);
  assert.equal(TOC_DRAWER_OPEN_LABEL, '打开目录');
  assert.equal(TOC_DRAWER_CLOSE_LABEL, '关闭目录');
  assert.equal(TOC_DRAWER_TITLE, '目录');
  assert.equal(TOC_DRAWER_ROOT_CLASS, 'toc-drawer-root');
  assert.equal(TOC_DRAWER_OVERLAY_ATTR, 'data-toc-drawer-overlay');

  assert.match(backToTopCss, /bottom:\s*2rem/);
  assert.match(backToTopCss, /width:\s*42px/);
  assert.match(backToTopCss, /height:\s*42px/);
  assert.match(tocCss, /bottom:\s*calc\(2rem \+ 42px \+ 12px\)/);
  assert.match(
    tocCss,
    new RegExp(`@media \\(min-width:\\s*${TOC_DRAWER_DESKTOP_MIN_WIDTH}px\\)[\\s\\S]*\\.toc-drawer-root`),
  );
  assert.match(tocCss, /background-color:\s*var\(--surface\)/);
});
