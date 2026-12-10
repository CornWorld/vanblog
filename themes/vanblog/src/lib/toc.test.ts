// lib/toc.ts 与 lib/upstreamMarkdown.ts 的回归测试:目录取材,和 Markdown DOM 对齐层
// (把管线输出的代码块工具条换成上游 vendor CSS 认的类名)。
// 这两处是对渲染后的 HTML 做字符串处理,守的是几类会悄悄坏掉的情形——KaTeX 三份
// 文本拼在一起、脚注标题进了目录、管线的形态变了而正则还认旧样子。
// 标题、链接、行号这些结构性的标记由平台管线输出,口径钉在 app/test/markdown.test.mjs。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { extractHeadings, hasHeadings } from './toc.ts';
import { upstreamDom } from './upstreamMarkdown.ts';

/** 平台管线对 `## 带公式 $E=mc^2$ 的标题` 的产物形态(KaTeX 双输出,已裁到需要的部分)。 */
const KATEX_INLINE = '<span class="katex"><span class="katex-mathml"><span class="katex"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></mrow><annotation encoding="application/x-tex">E=mc^2</annotation></semantics></math></span></span><span class="katex-html" aria-hidden="true"><span class="base"><span class="strut"></span><span class="mord">E</span><span class="mspace"></span><span class="mrel">=</span><span class="mord mathnormal">m</span><span class="mord"><span class="mord mathnormal">c</span><span class="msupsub"><span class="vlist"><span class="vlist-r"><span class="vlist"><span class="sizing reset-size6 size3"><span class="mtn">2</span></span></span></span></span></span></span></span></span></span>';
/** 管线对脚注列表的输出:隐藏标题原样放行(不加 data-id、不加永久链接)。 */
const FOOTNOTES_HEADING = '<h2 class="sr-only" id="footnote-label">Footnotes</h2>';

/** 管线给代码块输出的外壳与工具条(app/src/lib/markdown/plugins/rehype-code-block.ts)。 */
const PIPELINE_CODE_BLOCK =
  '<pre class="code-block-wrapper" style="background-color:#fff" tabindex="0" data-language="js"><div class="code-header" style="display:flex;justify-content:flex-end;padding:2px 8px;font-size:12px;color:var(--text-muted,var(--color-text-muted,#6f7177))"><span class="code-lang">js</span><button type="button" class="code-copy-btn" aria-label="复制代码" title="复制代码" style="cursor:pointer;margin-left:8px">复制</button></div><code><span class="code-line" data-line="1"><span class="code-line-content"><span class="line">console.log(1);</span></span></span></code></pre>';

test('目录取材:h1–h6、按文档顺序、层级对;没有 id 的标题不算', () => {
  const html = [
    '<h1 id="a">一级</h1>',
    '<h2 id="b">二级</h2>',
    '<h3>没 id</h3>',
    '<h4 id="d">四级</h4>',
    '<h5 id="e">五级</h5>',
    '<h6 id="f">六级</h6>',
  ].join('');
  assert.deepEqual(extractHeadings(html).map((it) => [it.level, it.text, it.id, it.html]), [
    [1, '一级', 'a', undefined],
    [2, '二级', 'b', undefined],
    [4, '四级', 'd', undefined],
    [5, '五级', 'e', undefined],
    [6, '六级', 'f', undefined],
  ]);
  assert.equal(extractHeadings('<p>no headings</p>').length, 0);
});

test('目录取材:带公式的标题只取可见的那份 KaTeX,文案不再三份拼在一起', () => {
  const html = `<h2 id="heading-math">带公式 ${KATEX_INLINE} 的标题</h2>`;
  const [item] = extractHeadings(html);
  assert.equal(item.text, '带公式 E=mc2 的标题');
  assert.match(item.html ?? '', /class="katex-html"/);
  assert.doesNotMatch(item.html ?? '', /katex-mathml|<annotation|E=mc\^2/);
});

test('目录取材:脚注标题不进目录;全文只有它时不算有目录', () => {
  assert.deepEqual(extractHeadings(FOOTNOTES_HEADING), []);
  // data-id 不是 id:只有 data-id 的标签不算带锚点
  assert.equal(hasHeadings('<h2 data-id="x">标题</h2>'), false);
  assert.equal(hasHeadings(FOOTNOTES_HEADING), false);
  assert.equal(hasHeadings(`${FOOTNOTES_HEADING}<h2 id="real">正文标题</h2>`), true);
  assert.deepEqual(extractHeadings(`${FOOTNOTES_HEADING}<h2 id="real">正文标题</h2>`).map((it) => it.id), ['real']);
});

test('目录取材:标题末尾的永久链接不算进文案,行内标记保留在 html 里', () => {
  const html = '<h3 id="x" data-id="x" class="markdown-heading">用 <code class="code-inline">pnpm</code> 装<a class="heading-permalink" href="#x" title="用 pnpm 装">#</a></h3>';
  const [item] = extractHeadings(upstreamDom(html));
  assert.equal(item.text, '用 pnpm 装');
  assert.match(item.html ?? '', /<code class="code-inline">pnpm<\/code>/);
  assert.doesNotMatch(item.html ?? '', /heading-permalink/);
});

test('目录取材:h2 里嵌了别的标签时,收尾按同名标题配对,不跨块', () => {
  const html = '<h2 id="one">前 <span>a</span> 后</h2><p>正文</p><h2 id="two">后</h2>';
  assert.deepEqual(extractHeadings(html).map((it) => it.id), ['one', 'two']);
});

test('DOM 对齐:外壳挪到 pre 外,工具条换成上游的类名,按钮是空文字的 button', () => {
  const out = upstreamDom(PIPELINE_CODE_BLOCK);
  assert.equal(
    out,
    '<div class="code-block-wrapper relative"><div class="header-right flex" style="color: #6f7177"><span class="language-tag mr-1" style="line-height: 21px">js</span><button type="button" class="code-copy-btn" aria-label="复制代码"></button></div><pre style="background-color:#fff" tabindex="0" data-language="js"><code><span class="code-line" data-line="1"><span class="code-line-content"><span class="line">console.log(1);</span></span></span></code></pre></div>',
  );
});
test('DOM 对齐:一段里有多个代码块时逐个替换,中间的正文不动', () => {
  const out = upstreamDom(`<p>前</p>${PIPELINE_CODE_BLOCK}<p>间</p>${PIPELINE_CODE_BLOCK}<p>后</p>`);
  assert.equal((out.match(/class="code-block-wrapper relative"/g) ?? []).length, 2);
  assert.equal((out.match(/class="code-header"/g) ?? []).length, 0);
  for (const text of ['<p>前</p>', '<p>间</p>', '<p>后</p>']) assert.ok(out.includes(text), text);
});

test('DOM 对齐:不是管线那副形态的代码块原样放行', () => {
  for (const html of [
    // mermaid 块:管线不加外壳
    '<pre><code class="language-mermaid">graph TD;\n</code></pre>',
    // 外壳的类名或 data-language 不是约定的写法
    '<pre class="code-block-wrapper other" data-language="js"><code>x</code></pre>',
    '<pre class="code-block-wrapper"><code>没有 data-language</code></pre>',
    '<p>没有代码块</p>',
  ]) {
    assert.equal(upstreamDom(html), html);
  }
});

test('DOM 对齐:标题、链接、容器不再经手,进出一致', () => {
  const html = [
    '<h2 id="第一节" data-id="第一节" class="markdown-heading">第一节<a class="heading-permalink" href="#%E7%AC%AC%E4%B8%80%E8%8A%82" title="第一节">#</a></h2>',
    '<p><a href="#user-content-fn-1" id="user-content-fnref-1">1</a><a href="https://example.com/" target="_blank" rel="noopener noreferrer">外链</a></p>',
    '<div class="custom-container tip"><p class="custom-container-title tip">提示</p><p>用 <code class="code-inline">x</code></p></div>',
    FOOTNOTES_HEADING,
  ].join('');
  assert.equal(upstreamDom(html), html);
});
