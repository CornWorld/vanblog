/**
 * 主题级 Markdown DOM 对齐层:平台管线产物 → 上游 bytemd 插件的 DOM 形态。
 *
 * 结构、行为相关的标记都在管线里了(app/src/lib/markdown/plugins/):标题的 class /
 * data-id / 永久链接、页内锚点不加新标签页属性、脚注标题跳过、复制按钮(真 button)、
 * 每行的 .code-line、容器标题类型类、行内 code-inline。所有主题拿到的是同一份。
 *
 * 这里只剩代码块的外观,上游和平台的 DOM 形态本来就不同:
 * - 平台管线:pre.code-block-wrapper > [div.code-header, code](外壳不能动,第三方的
 *   DreamCat 也按这个形态认;base 主题、后台预览直接用)。
 * - 上游 bytemd customCodeBlock:div.code-block-wrapper > [div.header-right, pre]。
 *   工具条换成上游 vendor CSS 认的类名(styles/vendor/github-markdown.css 的
 *   .header-right / .code-copy-btn),上游插件内联的那两行样式照搬。
 * - wrapper 外移到 pre 之外:和上游 DOM 同构,pre 自己的内边距、滚动也好管。
 *   单遍整块替换,只命中带 code-block-wrapper 类的 pre;mermaid 等纯 <pre><code> 原样放行
 *   (旧两遍式给 mermaid 补了孤儿 </div>,曾撕裂壳层布局)。
 * - 复制按钮是真 <button>(上游 0a467331),不带文字:这个主题的图标是 .code-copy-btn::before
 *   画的。BaseLayout.astro 的点击委托按 .code-copy-btn 认。
 *
 * 代码高亮保持平台 shiki 内联色(--shiki-dark 暗色变量),上游是 hljs 类:有意分叉,
 * 见 docs/developer/vendor-islands-design.md 对照表。
 */
export function upstreamDom(html: string): string {
  return html.replace(
    /<pre class="code-block-wrapper"([^>]*)\sdata-language="([^"]*)"[^>]*>(?:<div class="code-header"[\s\S]*?<\/div>)?([\s\S]*?)<\/pre>/g,
    (_m, attrs: string, lang: string, body: string) =>
      `<div class="code-block-wrapper relative"><div class="header-right flex" style="color: #6f7177"><span class="language-tag mr-1" style="line-height: 21px">${lang}</span><button type="button" class="code-copy-btn" aria-label="复制代码"></button></div><pre${attrs} data-language="${lang}">${body}</pre></div>`,
  );
}
