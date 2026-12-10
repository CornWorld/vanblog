// vendor/markdowntoc/scrollToHeading.ts 的回归测试:上游 __tests__/scrollToHeading.spec.ts
// 里不依赖浏览器的部分,改写成 node:test。守两件事:标题位置按文档坐标算(不是相对
// 定位的文章卡片),图片加载把标题顶下去之后会重新滚到位。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { headingScrollTop, scrollElUntilSettled, waitForNavEl } from '../vendor/markdowntoc/scrollToHeading.ts';
import type { NavItem } from '../vendor/MarkdownTocBar.tsx';

const item = { index: 3, level: 2, text: '配置 DHCP 引导选项', id: 'conf-dhcp' } as NavItem;

/** 让代码读到的页面 scrollY 跟测试里的一致(它读 window.pageYOffset / documentElement.scrollTop)。
 *  node 下 window / document 都不存在,代码按 0 算。返回还原函数。 */
function fakePageScroll(getScrollY: () => number): () => void {
  const g = globalThis as Record<string, unknown>;
  const hadWindow = 'window' in g;
  const hadDocument = 'document' in g;
  const prevWindow = g.window;
  const prevDocument = g.document;
  Object.defineProperty(g, 'window', {
    configurable: true,
    get: () => ({ get pageYOffset() {
      return getScrollY();
    } }),
  });
  Object.defineProperty(g, 'document', {
    configurable: true,
    value: { documentElement: { scrollTop: 0 }, body: { scrollTop: 0 } },
  });
  return () => {
    if (hadWindow) Object.defineProperty(g, 'window', { configurable: true, value: prevWindow });
    else delete g.window;
    if (hadDocument) Object.defineProperty(g, 'document', { configurable: true, value: prevDocument });
    else delete g.document;
  };
}

/** 文章卡片(.post-card,position: relative)在文档里的位置。offsetTop 相对它算,比文档坐标小。 */
const CARD_TOP = 300;

/** 标题元素替身:docTop 是标题在文档里的位置;offsetTop 相对卡片,getBoundingClientRect 给的是视口位置。 */
function fakeHeading(docTop: () => number, getScrollY: () => number): HTMLElement {
  return {
    get offsetTop() {
      return docTop() - CARD_TOP;
    },
    getBoundingClientRect: () => ({ top: docTop() - getScrollY() }),
  } as unknown as HTMLElement;
}

test('目标滚动位置:按文档坐标减去吸顶导航的高度,页面顶部附近直接归 0', () => {
  const restore = fakePageScroll(() => 0);
  try {
    assert.equal(headingScrollTop(fakeHeading(() => 400, () => 0), 56), 344);
    assert.equal(headingScrollTop(fakeHeading(() => 80, () => 0), 0), 0);
  } finally {
    restore();
  }
});

test('页面已经滚过一段:视口位置和 offsetTop 都偏小,目标仍是文档坐标', () => {
  const scrollY = 1000;
  const restore = fakePageScroll(() => scrollY);
  try {
    const el = fakeHeading(() => 3000, () => scrollY);
    assert.equal(el.getBoundingClientRect().top, 2000);
    assert.equal(el.offsetTop, 3000 - CARD_TOP);
    // 按 offsetTop 算会少滚 CARD_TOP(线上实测少 72px,吸顶导航盖住标题)
    assert.equal(headingScrollTop(el, 56), 2944);
  } finally {
    restore();
  }
});

test('图片加载后标题被顶下去,会跟着重新滚到位', async () => {
  let docTop = 240;
  let scrollY = 0;
  let t = 0;
  const jumps: number[] = [];
  const restore = fakePageScroll(() => scrollY);
  try {
    await scrollElUntilSettled(fakeHeading(() => docTop, () => scrollY), 0, {
      initialDuration: 0,
      settleMs: 200,
      now: () => t,
      getScrollY: () => scrollY,
      waitFrame: async () => {
        t += 20;
        // 上方的 lazy 图片这时才撑开
        if (t === 40) docTop = 2400;
      },
      jump: async (top) => {
        jumps.push(top);
        scrollY = top;
      },
    });
  } finally {
    restore();
  }
  assert.ok(jumps.some((top) => top >= 2300), jumps.join(','));
  assert.equal(scrollY, 2400);
});

test('版面一开始就是稳的:不空转,很快结束', async () => {
  let ticks = 0;
  let t = 0;
  const jumps: number[] = [];
  const restore = fakePageScroll(() => 1000);
  try {
    await scrollElUntilSettled(fakeHeading(() => 1000, () => 1000), 0, {
      initialDuration: 0,
      settleMs: 5000,
      now: () => t,
      getScrollY: () => 1000,
      waitFrame: async () => {
        ticks += 1;
        t += 16;
      },
      jump: async (top) => {
        jumps.push(top);
      },
    });
  } finally {
    restore();
  }
  assert.deepEqual(jumps, []);
  assert.ok(ticks <= 3, `ticks=${ticks}`);
});

test('等标题元素出现:已在 DOM 里立即返回;监听到出现后返回;超时拿不到返回 undefined', async () => {
  const present = { id: 'present' } as HTMLElement;
  assert.equal(await waitForNavEl(item, [item], { getElement: () => present, observe: () => () => {} }), present);

  let el: HTMLElement | undefined;
  const late = { id: 'late' } as HTMLElement;
  const observers: Array<() => void> = [];
  const pending = waitForNavEl(item, [item], {
    getElement: () => el,
    observe: (cb) => {
      observers.push(cb);
      return () => {};
    },
    timeoutMs: 1000,
  });
  queueMicrotask(() => {
    el = late;
    observers.forEach((cb) => cb());
  });
  assert.equal(await pending, late);

  assert.equal(await waitForNavEl(item, [item], { getElement: () => undefined, observe: () => () => {}, timeoutMs: 20 }), undefined);
});
