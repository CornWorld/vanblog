// vendor/pagenav 的回归测试:上游 __tests__/pageNav*.spec.ts 里纯逻辑的部分,
// 改写成 node:test。逻辑文件逐字拷自上游,这里守的是「搬运没搬坏」。
//
// 放在 src/lib 而不是 vendor 旁:test 脚本的 glob 是 src/lib/*.test.ts,且
// src/vendor 下每个文件都要有台账条目。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { calItemList, pageCount, pageHref, shouldShowPageNav } from '../vendor/pagenav/core.ts';
import type { PageItem, PageItemType, PageNavProps } from '../vendor/pagenav/core.ts';
import {
  PAGE_NAV_ITEM_ATTR,
  describePageNav,
  handlePageNavKeyDown,
  movePageNavFocusIndex,
} from '../vendor/pagenav/a11y.ts';
import type { PageNavNode } from '../vendor/pagenav/a11y.ts';
import {
  describePageNavJump,
  handlePageNavJumpKeyDown,
  handlePageNavJumpSubmit,
  parseJumpPage,
  resolvePageNavJump,
  shouldShowPageNavJump,
  submitPageNavJump,
} from '../vendor/pagenav/jump.ts';
import {
  pageNavControlClass,
  pageNavCurrentCls,
  pageNavDefaultCls,
  pageNavDisabledCls,
  pageNavNumberClass,
} from '../vendor/pagenav/classes.ts';

const propsOf = (overrides: Partial<PageNavProps> & Pick<PageNavProps, 'total'>): PageNavProps => ({
  current: 1,
  base: '/',
  more: '/page',
  ...overrides,
});
const itemsOf = (overrides: Partial<PageNavProps> & Pick<PageNavProps, 'total' | 'current'>) =>
  calItemList(propsOf(overrides));
const numbered = (items: PageItem[]) => items.filter((item) => item.type === 'link' || item.type === 'link-cur');
const ellipsisOf = (items: PageItem[]) =>
  items.filter((item) => item.type === 'pre-more' || item.type === 'next-more').map((item) => item.type);

test('页数与地址:第 1 页是 base,之后是 more/N;总页数 ≤ 1 不出分页', () => {
  assert.equal(pageCount(15), 3);
  assert.equal(pageCount(10, 5), 2);
  assert.equal(pageCount(15, 0), 3); // pageSize 为 0 回落默认 5(上游 || 语义)
  assert.equal(pageCount(0), 0);
  assert.equal(pageCount(-1), 0);
  assert.equal(pageCount(Number.NaN), 0);
  assert.equal(pageHref('/', '/page', 1), '/');
  assert.equal(pageHref('/', '/page', 0), '/');
  assert.equal(pageHref('/', '/page', 3), '/page/3');
  assert.equal(shouldShowPageNav(5), false);
  assert.equal(shouldShowPageNav(6), true);
});

test('条目模型:恰好一个 link-cur,首尾按当前页取禁用/可用', () => {
  const cases: Array<{
    total: number;
    current: number;
    pages?: number[];
    prev: PageItemType;
    next: PageItemType;
    ellipsis?: PageItemType[];
  }> = [
    { total: 15, current: 1, pages: [1, 2, 3], prev: 'pre-btn-disable', next: 'next-btn' },
    { total: 15, current: 2, pages: [1, 2, 3], prev: 'pre-btn', next: 'next-btn' },
    { total: 15, current: 3, pages: [1, 2, 3], prev: 'pre-btn', next: 'next-btn-disable' },
    { total: 50, current: 2, prev: 'pre-btn', next: 'next-btn', ellipsis: ['next-more'] },
    { total: 50, current: 4, prev: 'pre-btn', next: 'next-btn', ellipsis: ['next-more'] },
    { total: 50, current: 6, prev: 'pre-btn', next: 'next-btn', ellipsis: ['pre-more', 'next-more'] },
    { total: 50, current: 9, prev: 'pre-btn', next: 'next-btn', ellipsis: ['pre-more'] },
    { total: 50, current: 10, prev: 'pre-btn', next: 'next-btn-disable', ellipsis: ['pre-more'] },
  ];
  for (const c of cases) {
    const label = `total=${c.total} current=${c.current}`;
    const items = itemsOf({ total: c.total, current: c.current });
    const current = items.filter((item) => item.type === 'link-cur');
    assert.equal(current.length, 1, label);
    assert.equal(current[0].page, c.current, label);
    if (c.pages) assert.deepEqual(numbered(items).map((item) => item.page), c.pages, label);
    assert.equal(items[0].type, c.prev, label);
    assert.equal(items.at(-1)?.type, c.next, label);
    assert.deepEqual(ellipsisOf(items), c.ellipsis ?? [], label);
    for (const item of numbered(items)) {
      assert.equal(item.href, item.page === 1 ? '/' : `/page/${item.page}`, `${label} 第 ${item.page} 页地址`);
    }
  }
});

test('每页条数参与总页数:最后一页的「下一页」按 pageSize 判断', () => {
  // 12 篇、每页 5 → 3 页;每页 6 → 2 页。
  assert.equal(itemsOf({ total: 12, current: 2 }).at(-1)?.type, 'next-btn');
  assert.equal(itemsOf({ total: 12, current: 3 }).at(-1)?.type, 'next-btn-disable');
  assert.equal(itemsOf({ total: 12, current: 2, pageSize: 6 }).at(-1)?.type, 'next-btn-disable');
});

test('渲染模型:省略号和到头的翻页不是链接、不进焦点序列', () => {
  const nodes = describePageNav(itemsOf({ total: 50, current: 10 }));
  const byKind = (kind: PageNavNode['kind']) => nodes.filter((node) => node.kind === kind);
  for (const node of byKind('ellipsis')) {
    assert.equal(node.ariaHidden, true);
    assert.equal(node.focusable, false);
    assert.equal(node.href, undefined);
    assert.equal(node.content, '•••');
  }
  for (const node of byKind('disabled')) {
    assert.equal(node.ariaDisabled, true);
    assert.equal(node.focusable, false);
    assert.equal(node.href, undefined);
  }
  assert.deepEqual(
    byKind('disabled').map((node) => node.ariaLabel),
    ['Next page'],
  );
  const links = byKind('link');
  assert.equal(links.length, 6); // 上一页 + 页码 1、7、8、9、10
  assert.ok(links.every((node) => typeof node.href === 'string' && node.focusable));
});

test('渲染模型:可用的翻页有读屏名称,当前页才带 aria-current', () => {
  const nodes = describePageNav(itemsOf({ total: 15, current: 2 }));
  assert.deepEqual(
    nodes.map((node) => node.ariaLabel ?? null),
    ['Previous page', null, null, null, 'Next page'],
  );
  assert.deepEqual(
    nodes.filter((node) => node.ariaCurrent === 'page').map((node) => node.page),
    [2],
  );
  assert.ok(nodes.filter((node) => node.type === 'link').every((node) => node.ariaCurrent === undefined));
});

test('左右键:一次移一个可聚焦项,两端不循环', () => {
  assert.equal(movePageNavFocusIndex(0, 0, 'ArrowRight'), -1);
  assert.equal(movePageNavFocusIndex(3, 0, 'ArrowLeft'), 0);
  assert.equal(movePageNavFocusIndex(3, 2, 'ArrowRight'), 2);
  assert.equal(movePageNavFocusIndex(3, 1, 'ArrowLeft'), 0);
  assert.equal(movePageNavFocusIndex(3, 1, 'ArrowRight'), 2);
  assert.equal(movePageNavFocusIndex(3, 7, 'ArrowRight'), 7);
});

/** 最小的 DOM 替身:count 个带 focus()/contains() 的「可聚焦项」。 */
function fakeNav(count: number, target: unknown) {
  const focused: number[] = [];
  let prevented = 0;
  const els = Array.from({ length: count }, (_, index) => ({
    focus: () => {
      focused.push(index);
    },
    contains: (_node: unknown): boolean => false,
  }));
  const event = {
    key: '',
    target,
    preventDefault: () => {
      prevented += 1;
    },
    currentTarget: { querySelectorAll: (selector: string) => (selector === `[${PAGE_NAV_ITEM_ATTR}]` ? els : []) },
  };
  return { event, els, focused, prevented: () => prevented };
}

test('左右键处理器:只在焦点落在分页项上时移动焦点,其它按键不拦', () => {
  const count = describePageNav(itemsOf({ total: 15, current: 2 })).filter((node) => node.focusable).length;
  assert.equal(count, 5); // 上一页 + 1、2、3 + 下一页
  const inner = {}; // <a> 里的 <div>:事件 target 是子节点

  const nav = fakeNav(count, undefined);
  nav.els[0].contains = (node: unknown) => node === inner;
  nav.event.target = nav.els[0];
  nav.event.key = 'ArrowRight';
  assert.equal(handlePageNavKeyDown(nav.event), 1);
  assert.deepEqual(nav.focused, [1]);

  const viaChild = fakeNav(count, inner);
  viaChild.els[1].contains = (node: unknown) => node === inner;
  viaChild.event.key = 'ArrowLeft';
  assert.equal(handlePageNavKeyDown(viaChild.event), 0);
  assert.deepEqual(viaChild.focused, [0]);

  const atEnd = fakeNav(count, undefined);
  atEnd.event.target = atEnd.els.at(-1);
  atEnd.event.key = 'ArrowRight';
  assert.equal(handlePageNavKeyDown(atEnd.event), count - 1);
  assert.deepEqual(atEnd.focused, []);

  const otherKey = fakeNav(count, undefined);
  otherKey.event.target = otherKey.els[0];
  otherKey.event.key = 'Enter';
  assert.equal(handlePageNavKeyDown(otherKey.event), null);
  assert.equal(otherKey.prevented(), 0);

  // 焦点在页码输入框里(不在任何分页项内):左右键留给数字输入的原生行为。
  const jumpInput = fakeNav(count, {});
  jumpInput.event.key = 'ArrowLeft';
  assert.equal(handlePageNavKeyDown(jumpInput.event), null);
  assert.equal(jumpInput.prevented(), 0);
});

test('页码解析:空串、非整数一律 null', () => {
  assert.equal(parseJumpPage(' 3 '), 3);
  assert.equal(parseJumpPage(''), null);
  assert.equal(parseJumpPage('   '), null);
  assert.equal(parseJumpPage('abc'), null);
  assert.equal(parseJumpPage('1.5'), null);
  assert.equal(parseJumpPage('1e3'), null);
  assert.equal(parseJumpPage('３'), null); // 全角数字
  assert.equal(parseJumpPage(undefined as unknown as string), null);
});

test('页码直达:合法页码跳到与页码链接相同的地址,其余原因明确且不跳', () => {
  const props = propsOf({ total: 50, current: 3 });
  assert.deepEqual(resolvePageNavJump('3', props), { ok: true, page: 3, href: '/page/3' });
  assert.deepEqual(resolvePageNavJump(' 1 ', props), { ok: true, page: 1, href: '/' });
  assert.deepEqual(resolvePageNavJump('10', props), { ok: true, page: 10, href: '/page/10' });
  assert.deepEqual(resolvePageNavJump('', props), { ok: false, reason: 'empty' });
  assert.deepEqual(resolvePageNavJump('abc', props), { ok: false, reason: 'invalid' });
  assert.deepEqual(resolvePageNavJump('2.5', props), { ok: false, reason: 'invalid' });
  for (const raw of ['0', '11', '-2', '999']) {
    assert.deepEqual(resolvePageNavJump(raw, props), { ok: false, reason: 'outofrange' }, raw);
  }
  assert.deepEqual(resolvePageNavJump('2', propsOf({ total: 5 })), { ok: false, reason: 'unavailable' });

  const visited: string[] = [];
  const navigate = (href: string) => visited.push(href);
  assert.deepEqual(submitPageNavJump('4', props, navigate), { ok: true, page: 4, href: '/page/4' });
  assert.deepEqual(visited, ['/page/4']);
  assert.equal(submitPageNavJump('11', props, navigate).ok, false);
  assert.equal(submitPageNavJump('', props, navigate).ok, false);
  assert.deepEqual(visited, ['/page/4']);
});

test('页码直达:表单提交和回车走同一条路,都拦默认行为', () => {
  const props = propsOf({ total: 50, current: 3 });
  const visited: string[] = [];
  const navigate = (href: string) => visited.push(href);
  const submit = () => {
    let prevented = 0;
    const result = handlePageNavJumpSubmit({ preventDefault: () => void prevented++ }, '5', props, navigate);
    return { result, prevented };
  };
  assert.deepEqual(submit(), { result: { ok: true, page: 5, href: '/page/5' }, prevented: 1 });

  const enter = () => {
    let prevented = 0;
    const result = handlePageNavJumpKeyDown({ key: 'Enter', preventDefault: () => void prevented++ }, '6', props, navigate);
    return { result, prevented };
  };
  assert.deepEqual(enter(), { result: { ok: true, page: 6, href: '/page/6' }, prevented: 1 });

  // 其它按键(含数字框里的左右键)不拦,交给原生行为。
  let prevented = 0;
  const other = handlePageNavJumpKeyDown({ key: 'ArrowLeft', preventDefault: () => void prevented++ }, '6', props, navigate);
  assert.equal(other, null);
  assert.equal(prevented, 0);
  assert.deepEqual(visited, ['/page/5', '/page/6']);
});

test('页码直达控件:多页才出现,输入框范围 1..总页数', () => {
  assert.equal(shouldShowPageNavJump(5), false);
  assert.equal(shouldShowPageNavJump(6), true);
  const model = describePageNavJump(propsOf({ total: 50 }));
  assert.equal(model.visible, true);
  assert.equal(model.totalPages, 10);
  assert.deepEqual(
    { min: model.input.min, max: model.input.max, step: model.input.step, type: model.input.type },
    { min: 1, max: 10, step: 1, type: 'number' },
  );
  const single = describePageNavJump(propsOf({ total: 3 }));
  assert.equal(single.visible, false);
  assert.equal(single.input.max, 1);
});

const tokens = (cls: string) => cls.split(/\s+/);

test('类名:亮色下当前页与普通页不同底不同字,暗色各自保留', () => {
  assert.ok(tokens(pageNavDefaultCls).includes('bg-white'));
  assert.ok(!tokens(pageNavCurrentCls).includes('bg-white'));
  assert.ok(tokens(pageNavCurrentCls).includes('bg-gray-700'));
  assert.ok(tokens(pageNavCurrentCls).includes('text-white'));
  assert.ok(tokens(pageNavCurrentCls).includes('font-medium'));
  assert.ok(tokens(pageNavDefaultCls).includes('text-gray-600'));
  assert.match(pageNavCurrentCls, /\bdark:bg-dark-hover\b/);
  assert.match(pageNavDefaultCls, /\bdark:bg-dark-1\b/);
  assert.notEqual(pageNavNumberClass(true), pageNavNumberClass(false));
});

test('类名:到头的翻页压灰、不可点、无 hover;可用的是 hover 不是压灰', () => {
  const disabled = pageNavControlClass(true);
  const enabled = pageNavControlClass(false);
  assert.equal(disabled, `inline-flex justify-center items-center transition-all ${pageNavDisabledCls}`);
  assert.ok(tokens(disabled).includes('bg-white'));
  assert.ok(disabled.includes('cursor-not-allowed'));
  assert.ok(disabled.includes('opacity-40'));
  assert.doesNotMatch(disabled, /hover:/);
  assert.match(enabled, /hover:bg-gray-200/);
  assert.ok(!enabled.includes('cursor-not-allowed'));
  assert.ok(!enabled.includes('opacity-40'));
  assert.ok(!disabled.includes('bg-gray-700'));
});
