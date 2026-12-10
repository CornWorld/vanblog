// vendor/commentCount.ts 的回归测试:Artalk v2 的计数接口、响应解析、节点填充。
// 守的是「请求发给真实存在的路由」和「取不到不显示假 0」。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { commentCountUrl, fillCommentCounts, parseCommentCounts } from '../vendor/commentCount.ts';

test('请求地址:stats/page_comment,page_keys 逗号分隔,site_name 带站点名', () => {
  const url = new URL(commentCountUrl('http://x/comments', 'VanBlog', ['/post/a', '/post/b']));
  assert.equal(url.pathname, '/comments/api/v2/stats/page_comment');
  assert.equal(url.searchParams.get('page_keys'), '/post/a,/post/b');
  assert.equal(url.searchParams.get('site_name'), 'VanBlog');
  // 旧地址 /api/v2/stats 在 Artalk v2.10 里是 404
  assert.ok(!url.pathname.endsWith('/stats'));
});

test('服务地址末尾的斜杠不叠加;站点名和路径照常转义', () => {
  const url = new URL(commentCountUrl('https://blog.example.com/comments/', '我的 站点', ['/post/带 空格?x=1']));
  assert.equal(url.origin + url.pathname, 'https://blog.example.com/comments/api/v2/stats/page_comment');
  assert.equal(url.searchParams.get('site_name'), '我的 站点');
  assert.equal(url.searchParams.get('page_keys'), '/post/带 空格?x=1');
});

test('响应解析:{data:{page_key:数量}} → Map', () => {
  const counts = parseCommentCounts({ data: { '/post/a': 3, '/post/b': 0 } });
  assert.deepEqual(
    [...counts],
    [
      ['/post/a', 3],
      ['/post/b', 0],
    ],
  );
});

test('响应解析:形状不对抛错;非数字的值跳过', () => {
  const bad = [null, undefined, {}, { data: null }, { data: [] }, { data: 'x' }, 'ok'];
  bad.forEach((json) => {
    assert.throws(() => parseCommentCounts(json), /data/, JSON.stringify(json) ?? String(json));
  });
  assert.deepEqual([...parseCommentCounts({ data: { '/post/a': '3', '/post/b': 7 } })], [['/post/b', 7]]);
});

// ── 节点填充(DOM 替身 + 假 fetch) ──

/** 最小的计数节点替身:只实现 fillCommentCounts 用到的东西。 */
interface FakeNode {
  textContent: string;
  attrs: Map<string, string>;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}

function fakeNode(path: string): FakeNode {
  const attrs = new Map<string, string>([['data-path', path]]);
  return {
    attrs,
    textContent: '...',
    getAttribute: (name) => attrs.get(name) ?? null,
    setAttribute: (name, value) => {
      attrs.set(name, value);
    },
  };
}

/** root 替身:nodes 是活的数组,测试中途往里 push 就等于「新卡片水合后出现在 DOM 里」。 */
function fakeRoot(nodes: FakeNode[]): ParentNode {
  return {
    querySelectorAll: (selector: string) => {
      assert.equal(selector, '.waline-comment-count[data-path]:not([data-count-state])');
      return nodes.filter((n) => !n.attrs.has('data-count-state'));
    },
  } as unknown as ParentNode;
}

type Reply = { ok: boolean; body: unknown } | Error;

/** 替换全局 fetch:记录每次请求的地址,按 script 逐个回应。 */
function stubFetch(script: Reply[]): { calls: string[]; restore: () => void } {
  const g = globalThis as { fetch?: unknown };
  const prev = g.fetch;
  const calls: string[] = [];
  g.fetch = (input: string | URL) => {
    calls.push(String(input));
    // script 用完后沿用最后一个回应
    const reply = script[Math.min(calls.length, script.length) - 1];
    return new Promise((resolve, reject) => {
      queueMicrotask(() => {
        if (reply instanceof Error) {
          reject(reply);
          return;
        }
        const r = reply as Exclude<Reply, Error>;
        resolve({ ok: r.ok, status: r.ok ? 200 : 404, json: async () => r.body });
      });
    });
  };
  return { calls, restore: () => void (g.fetch = prev) };
}

/** fetch → json → 写入要过几轮微任务。 */
const settle = async () => {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
};

const state = (node: FakeNode) => [node.textContent, node.attrs.get('data-count-state')];

async function withFetch<T>(script: Reply[], run: (calls: string[]) => Promise<T>): Promise<{ calls: string[]; result: T }> {
  const stub = stubFetch(script);
  try {
    return { calls: stub.calls, result: await run(stub.calls) };
  } finally {
    stub.restore();
  }
}

test('同一页的卡片并成一次请求;同一个 path 出现多次只查一次', async () => {
  const a = fakeNode('/post/a');
  const a2 = fakeNode('/post/a');
  const b = fakeNode('/post/b');
  const { calls } = await withFetch([{ ok: true, body: { data: { '/post/a': 3, '/post/b': 0 } } }], async (calls) => {
    fillCommentCounts('http://x/comments', 'VanBlog', fakeRoot([a, a2, b]));
    assert.equal(calls.length, 1);
    assert.equal(a.attrs.get('data-count-state'), 'loading');
    await settle();
  });
  assert.equal(new URL(calls[0]).searchParams.get('page_keys'), '/post/a,/post/b');
  assert.deepEqual([a, a2, b].map(state), [
    ['3', 'filled'],
    ['3', 'filled'],
    ['0', 'filled'],
  ]);
});

test('超过一批的节点分多次请求,每批不超过 50 个 path', async () => {
  const nodes = Array.from({ length: 120 }, (_, i) => fakeNode(`/post/${i}`));
  const body = { data: Object.fromEntries(nodes.map((_, i) => [`/post/${i}`, i])) };
  const { calls } = await withFetch([{ ok: true, body }], async (calls) => {
    fillCommentCounts('http://x/comments', 'VanBlog', fakeRoot(nodes));
    await settle();
    assert.equal(calls.length, 3);
  });
  calls.forEach((url) => {
    const keys = new URL(url).searchParams.get('page_keys')?.split(',') ?? [];
    assert.ok(keys.length <= 50, `${keys.length} keys`);
  });
  assert.deepEqual(
    nodes.map((n) => n.textContent),
    nodes.map((_, i) => String(i)),
  );
});

test('HTTP 404(旧接口的处境):显示「—」并标记 error,不回落成 0', async () => {
  const a = fakeNode('/post/a');
  await withFetch([{ ok: false, body: { msg: 'Not Found' } }], async () => {
    fillCommentCounts('http://x/comments', 'VanBlog', fakeRoot([a]));
    await settle();
  });
  assert.deepEqual(state(a), ['—', 'error']);
});

test('网络错误 / 响应形状不对:也是「—」', async () => {
  const replies: Reply[] = [new Error('boom'), { ok: true, body: { foo: 1 } }];
  for (const reply of replies) {
    const a = fakeNode('/post/a');
    await withFetch([reply], async () => {
      fillCommentCounts('http://x/comments', 'VanBlog', fakeRoot([a]));
      await settle();
    });
    assert.deepEqual(state(a), ['—', 'error'], String(reply));
  }
});

test('响应里缺某个 key:那一个节点按取不到处理,其余照填', async () => {
  const a = fakeNode('/post/a');
  const b = fakeNode('/post/b');
  await withFetch([{ ok: true, body: { data: { '/post/a': 2 } } }], async () => {
    fillCommentCounts('http://x/comments', 'VanBlog', fakeRoot([a, b]));
    await settle();
  });
  assert.deepEqual(state(a), ['2', 'filled']);
  assert.deepEqual(state(b), ['—', 'error']);
});

test('查过的节点不再请求:第二次调用只处理新出现的节点', async () => {
  const a = fakeNode('/post/a');
  const nodes = [a];
  const root = fakeRoot(nodes);
  const { calls } = await withFetch(
    [{ ok: true, body: { data: { '/post/a': 1 } } }, { ok: true, body: { data: { '/post/b': 5 } } }],
    async (calls) => {
      fillCommentCounts('http://x/comments', 'VanBlog', root);
      await settle();
      const b = fakeNode('/post/b');
      nodes.push(b);
      fillCommentCounts('http://x/comments', 'VanBlog', root);
      await settle();
      assert.deepEqual(state(b), ['5', 'filled']);
      assert.equal(calls.length, 2);
    },
  );
  assert.equal(new URL(calls[1]).searchParams.get('page_keys'), '/post/b');
  assert.deepEqual(state(a), ['1', 'filled']);
});

test('没有待查的节点:不发请求', async () => {
  const { calls } = await withFetch([], async () => {
    fillCommentCounts('http://x/comments', 'VanBlog', fakeRoot([]));
    await settle();
  });
  assert.equal(calls.length, 0);
});
