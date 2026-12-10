// vendor/keyboardA11y.ts、navbar/a11y.ts、searchcard/a11y.ts 的回归测试:上游
// __tests__/headerActionA11y.spec.ts、searchCardA11y.spec.ts 里纯逻辑的部分,改写成
// node:test;外加几条源码级断言,守 header 图标真的是 <button>/<a> 而不是带 onClick 的 <div>。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  activatesWithKey,
  dispatchKeyboardActivation,
  isFocusableActionControl,
} from '../vendor/keyboardA11y.ts';
import {
  HEADER_ACTION_LABELS,
  ICON_ACTION_BUTTON_CLASS,
  describeHeaderActions,
  headerActionIsKeyboardActivatable,
} from '../vendor/navbar/a11y.ts';
import {
  SEARCH_CLEAR_BUTTON_CLASS,
  SEARCH_DIALOG_FOCUSABLE_SELECTOR,
  SEARCH_DIALOG_INPUT_SELECTOR,
  SEARCH_RESULT_SELECTOR,
  SEARCH_INPUT_CLASS,
  describeSearchClearControl,
  describeSearchDialog,
  describeSearchInputAttrs,
  handleSearchDialogKeyDown,
  handleSearchShortcutKeyDown,
  moveSearchResultFocusIndex,
  nextSearchDialogTabIndex,
  openSearchFromUserGesture,
  searchClearIsKeyboardActivatable,
  shouldTrapSearchDialogTab,
} from '../vendor/searchcard/a11y.ts';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('键盘契约:按钮 Enter/空格,链接 Enter,其它元素都不激活', () => {
  assert.equal(activatesWithKey('button', 'Enter'), true);
  assert.equal(activatesWithKey('button', ' '), true);
  assert.equal(activatesWithKey('a', 'Enter'), true);
  assert.equal(activatesWithKey('a', ' '), false);
  assert.equal(activatesWithKey('div', 'Enter'), false);
  assert.equal(activatesWithKey('button', 'Escape'), false);

  assert.equal(isFocusableActionControl({ tagName: 'BUTTON', type: 'button' }), true);
  assert.equal(isFocusableActionControl({ tagName: 'BUTTON', type: 'submit' }), false);
  assert.equal(isFocusableActionControl({ tagName: 'A', href: '/admin' }), true);
  assert.equal(isFocusableActionControl({ tagName: 'A' }), false);
  assert.equal(isFocusableActionControl({ tagName: 'DIV' }), false);
  assert.equal(isFocusableActionControl({ tagName: 'BUTTON', type: 'button', disabled: true }), false);
  assert.equal(isFocusableActionControl({ tagName: 'BUTTON', type: 'button', tabIndex: -1 }), false);

  const fired: string[] = [];
  assert.equal(dispatchKeyboardActivation('button', ' ', () => fired.push('x')), true);
  assert.equal(dispatchKeyboardActivation('a', ' ', () => fired.push('x')), false);
  assert.deepEqual(fired, ['x']);
});

test('header 动作:搜索 / 主题 / RSS / 后台 / 菜单都有读屏名称,按钮可聚焦、后台是真链接', () => {
  assert.deepEqual(describeHeaderActions().map((c) => [c.kind, c.ariaLabel, c.tag]), [
    ['search', '搜索', 'button'],
    ['theme', '切换主题', 'button'],
    ['rss', 'RSS 订阅', 'button'],
    ['admin', '管理后台', 'a'],
    ['menu', '打开菜单', 'button'],
  ]);
  assert.deepEqual(describeHeaderActions({ showAdmin: false, showRss: false }).map((c) => c.kind), ['search', 'theme', 'menu']);
  assert.deepEqual(HEADER_ACTION_LABELS, {
    search: '搜索',
    theme: '切换主题',
    rss: 'RSS 订阅',
    admin: '管理后台',
    menu: '打开菜单',
  });
  for (const control of describeHeaderActions()) {
    assert.equal(control.focusable, true, control.kind);
    if (control.kind === 'admin') {
      assert.equal(control.href, '/admin');
      assert.equal(headerActionIsKeyboardActivatable(control, 'Enter'), true);
      assert.equal(headerActionIsKeyboardActivatable(control, ' '), false);
    } else {
      assert.equal(control.type, 'button', control.kind);
      assert.equal(headerActionIsKeyboardActivatable(control, 'Enter'), true, control.kind);
      assert.equal(headerActionIsKeyboardActivatable(control, ' '), true, control.kind);
    }
    assert.equal(headerActionIsKeyboardActivatable(control, 'Escape'), false, control.kind);
  }
});

test('源码接线:搜索 / 菜单 / 主题 / RSS 是 <button type="button">,后台是 <a>,没有 div+onClick', () => {
  const nav = read('../vendor/NavBar.tsx');
  const theme = read('../vendor/ThemeButton.tsx');
  const rss = read('../vendor/RssButton.tsx');
  const admin = read('../vendor/AdminButton.tsx');
  const search = read('../vendor/SearchCard.tsx');
  assert.match(nav, /<button[\s\S]*type="button"[\s\S]*HEADER_ACTION_LABELS\.search/);
  assert.match(nav, /<button[\s\S]*type="button"[\s\S]*HEADER_ACTION_LABELS\.menu/);
  assert.match(nav, /aria-controls="nav-mobile"/);
  assert.match(theme, /<button[\s\S]*type="button"[\s\S]*HEADER_ACTION_LABELS\.theme/);
  assert.match(rss, /<button[\s\S]*type="button"[\s\S]*HEADER_ACTION_LABELS\.rss/);
  assert.match(rss, /CopyToClipboard/);
  assert.match(admin, /<a\s+href="\/admin"/);
  assert.match(admin, /target="_blank"/);
  assert.doesNotMatch(admin, /window\.open\(/);
  assert.doesNotMatch(nav, /<div\s+onClick=\{\(\) => \{\s+setShowSearch/);
  // 搜索入口经 SearchCard 的 handle 在用户手势同一轮里打开(iOS Safari 才会弹键盘)
  assert.match(nav, /searchCardRef\.current\?\.openFromUserGesture\(\)/);
  assert.match(nav, /ref=\{searchCardRef\}/);
  assert.match(search, /useImperativeHandle\(ref, \(\) => \(\{\s*openFromUserGesture,?\s*\}\)\)/);
  for (const src of [nav, theme, rss, admin]) {
    assert.doesNotMatch(src, /aria-label="(light|dark|auto) icon"/);
  }
  assert.equal(ICON_ACTION_BUTTON_CLASS, 'bg-transparent border-0 p-0 appearance-none');
});

test('搜索弹窗:对话框 / 清除按钮的名称与属性', () => {
  assert.deepEqual(describeSearchDialog(), { role: 'dialog', ariaModal: true, ariaLabel: '搜索' });
  const clearControl = describeSearchClearControl();
  assert.equal(clearControl.tag, 'button');
  assert.equal(clearControl.type, 'button');
  assert.equal(clearControl.ariaLabel, '清除搜索');
  assert.equal(clearControl.focusable, true);
  assert.equal(searchClearIsKeyboardActivatable('Enter'), true);
  assert.equal(searchClearIsKeyboardActivatable(' '), true);
  assert.equal(searchClearIsKeyboardActivatable('Escape'), false);
  // 清除按钮只做透明度过渡,不再放大(#173 那个扎眼的动画)
  assert.match(SEARCH_CLEAR_BUTTON_CLASS, /hover:opacity-100/);
  assert.doesNotMatch(SEARCH_CLEAR_BUTTON_CLASS, /hover:scale|transform/);
  assert.deepEqual(describeSearchInputAttrs(), {
    type: 'search',
    inputMode: 'search',
    enterKeyHint: 'search',
    autoComplete: 'off',
    spellCheck: false,
    autoCapitalize: 'off',
    autoCorrect: 'off',
  });
  assert.equal(SEARCH_INPUT_CLASS, 'search-dialog-input');
  // 原生 type=search 的清除钮靠 .search-dialog-input 隐藏,弹窗自己有可键盘操作的清除按钮
  assert.match(read('../styles/vendor/upstream-globals.css'), /\.search-dialog-input::-webkit-search-cancel-button/);
  assert.ok(read('../vendor/SearchCard.tsx').includes('className={`w-full ml-2 text-base ${SEARCH_INPUT_CLASS}`}'));
});

test('打开搜索:同一轮里先显示遮罩与弹窗、再聚焦输入框(iOS Safari 的手势要求)', () => {
  const order: string[] = [];
  const overlay = { style: { visibility: 'hidden' } };
  const dialog = {
    style: { transform: 'scale(0)' },
    setAttribute: (name: string, value: string) => order.push(`attr:${name}=${value}`),
  };
  const input = {
    focus: () => {
      assert.equal(overlay.style.visibility, 'visible');
      assert.equal(dialog.style.transform, 'scale(100%)');
      order.push('focus');
    },
  };
  let visible = false;
  const opened = openSearchFromUserGesture({
    overlay,
    dialog,
    input,
    setVisible: (v) => {
      visible = v;
      order.push('setVisible');
    },
    setBodyOverflow: (overflow) => order.push(`overflow:${overflow}`),
  });
  assert.equal(opened, true);
  assert.equal(visible, true);
  assert.deepEqual(order, ['setVisible', 'overflow:hidden', 'attr:aria-hidden=false', 'focus']);
  assert.equal(openSearchFromUserGesture({ setVisible: () => {} }), false); // 没有输入框:开了但不聚焦
});

test('快捷键:Esc 关、⌘K/Ctrl+K 开,其余不拦', () => {
  const calls: string[] = [];
  const fire = (overrides: Partial<Parameters<typeof handleSearchShortcutKeyDown>[0]>) =>
    handleSearchShortcutKeyDown({
      key: '',
      visible: false,
      preventDefault: () => calls.push('prevent'),
      onOpen: () => calls.push('open'),
      onClose: () => calls.push('close'),
      ...overrides,
    });
  assert.equal(fire({ key: 'Escape', visible: false }), null); // 没开时 Esc 不归弹窗管
  assert.equal(fire({ key: 'Escape', visible: true }), 'close');
  assert.equal(fire({ key: 'k', metaKey: true }), 'open');
  assert.equal(fire({ key: 'K', ctrlKey: true }), 'open');
  assert.equal(fire({ key: 'k' }), null);
  assert.equal(fire({ key: 'Enter' }), null);
  assert.deepEqual(calls, ['prevent', 'close', 'prevent', 'open', 'prevent', 'open']);
});

test('Tab 循环与 ↑↓:下标计算', () => {
  assert.equal(nextSearchDialogTabIndex(0, 0, false), -1);
  assert.equal(nextSearchDialogTabIndex(3, -1, false), 0); // 焦点在弹窗外 → 第一个
  assert.equal(nextSearchDialogTabIndex(3, -1, true), 2); // Shift+Tab → 最后一个
  assert.equal(nextSearchDialogTabIndex(3, 2, false), 0); // 末尾绕回
  assert.equal(nextSearchDialogTabIndex(3, 0, true), 2); // 开头绕到末尾
  assert.equal(nextSearchDialogTabIndex(3, 1, false), 2);
  assert.equal(shouldTrapSearchDialogTab(3, 1, false), false); // 中间不拦,交给浏览器
  assert.equal(shouldTrapSearchDialogTab(3, 1, true), false);
  assert.equal(shouldTrapSearchDialogTab(3, 2, false), true);
  assert.equal(shouldTrapSearchDialogTab(3, 0, true), true);
  assert.equal(shouldTrapSearchDialogTab(3, -1, false), true); // 焦点逃出弹窗
  assert.equal(shouldTrapSearchDialogTab(0, 0, false), true);

  assert.equal(moveSearchResultFocusIndex(0, -1, 'ArrowDown'), -1); // 没有结果
  assert.equal(moveSearchResultFocusIndex(3, -1, 'ArrowDown'), 0); // 输入框 → 第一条
  assert.equal(moveSearchResultFocusIndex(3, 1, 'ArrowDown'), 2);
  assert.equal(moveSearchResultFocusIndex(3, 2, 'ArrowDown'), 2); // 到底不绕
  assert.equal(moveSearchResultFocusIndex(3, 2, 'ArrowUp'), 1);
  assert.equal(moveSearchResultFocusIndex(3, 0, 'ArrowUp'), -1); // 第一条 → 回输入框
  assert.equal(moveSearchResultFocusIndex(3, -1, 'ArrowUp'), -1);
});

/** 弹窗 DOM 替身:输入框、清除按钮、三条结果链接。 */
function fakeDialog() {
  const focused: string[] = [];
  const el = (name: string) => ({
    name,
    focus: () => {
      focused.push(name);
    },
    contains: (node: { name?: string } | null | undefined) => node?.name === name,
  });
  const input = el('input');
  const clear = el('clear');
  const results = [el('r0'), el('r1'), el('r2')];
  const focusable = [input, clear, ...results];
  const dialog = {
    name: 'dialog',
    querySelectorAll: (selector: string) => {
      if (selector === SEARCH_DIALOG_FOCUSABLE_SELECTOR) return focusable;
      if (selector === SEARCH_RESULT_SELECTOR) return results;
      throw new Error(`unexpected selector: ${selector}`);
    },
    querySelector: (selector: string) => (selector === SEARCH_DIALOG_INPUT_SELECTOR ? input : null),
  };
  const fire = (overrides: Partial<Parameters<typeof handleSearchDialogKeyDown>[0]>) => {
    const prevented: number[] = [];
    const result = handleSearchDialogKeyDown({
      key: '',
      visible: true,
      currentTarget: dialog,
      target: input,
      preventDefault: () => prevented.push(1),
      ...overrides,
    });
    return { result, prevented: prevented.length };
  };
  return { fire, focused, input, clear, results, dialog };
}

test('弹窗按键:Tab 只在绕回/逃出时拦,↑↓ 在结果与输入框间移动', () => {
  const d = fakeDialog();
  // Tab 序列:输入框 → 清除 → r0 → r1 → r2 →(绕回)输入框
  assert.deepEqual(d.fire({ key: 'Tab' }), { result: null, prevented: 0 }); // 输入框往后:交给浏览器
  assert.deepEqual(d.fire({ key: 'Tab', target: d.clear }), { result: null, prevented: 0 }); // 中间:交给浏览器
  assert.deepEqual(d.fire({ key: 'Tab', target: d.results[2] }), { result: 'tab', prevented: 1 }); // 末尾 → 绕回输入框
  assert.deepEqual(d.fire({ key: 'Tab', shiftKey: true, target: d.input }), { result: 'tab', prevented: 1 }); // 开头 Shift+Tab → 末尾
  assert.deepEqual(d.fire({ key: 'Tab', shiftKey: true, target: d.results[0] }), { result: null, prevented: 0 });
  assert.deepEqual(d.fire({ key: 'Tab', target: { name: 'outside' } }), { result: 'tab', prevented: 1 }); // 焦点逃出弹窗 → 拉回
  assert.deepEqual(d.focused, ['input', 'r2', 'input']);

  const e = fakeDialog();
  assert.deepEqual(e.fire({ key: 'ArrowDown' }), { result: 'result', prevented: 1 }); // 输入框 → 第一条
  assert.deepEqual(e.fire({ key: 'ArrowDown', target: e.results[0] }), { result: 'result', prevented: 1 });
  assert.deepEqual(e.fire({ key: 'ArrowDown', target: e.results[2] }), { result: 'result', prevented: 0 }); // 到底不动、不拦
  assert.deepEqual(e.fire({ key: 'ArrowUp', target: e.results[0] }), { result: 'input', prevented: 1 }); // 第一条 → 回输入框
  assert.deepEqual(e.fire({ key: 'ArrowUp', target: e.input }), { result: 'input', prevented: 0 });
  assert.deepEqual(e.fire({ key: 'Escape', target: e.results[0] }), { result: null, prevented: 0 }); // Esc 归 window 上的快捷键处理
  assert.deepEqual(e.focused, ['r0', 'r1', 'input']);
  assert.deepEqual(e.fire({ key: 'Tab', visible: false }), { result: null, prevented: 0 }); // 没开时不处理
});
