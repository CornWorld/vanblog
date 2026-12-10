import { visit } from "unist-util-visit";
import type { Element, Root } from "hast";
import { addClass, classList } from "./class-names";
import { wrapChildrenWithLineNumbers } from "./code-block-lines";

/**
 * Rehype plugin: wraps <pre><code> with code-header (language + copy button),
 * marks code lines, tags inline code with `code-inline`. Mermaid blocks are excluded.
 *
 *   <pre class="code-block-wrapper" … data-language="ts">
 *     <div class="code-header">
 *       <span class="code-lang">ts</span>
 *       <button type="button" class="code-copy-btn" aria-label="复制代码">复制</button>
 *     </div>
 *     <code><span class="code-line" data-line="1"><span class="code-line-content">…</span></span>…</code>
 *   </pre>
 *
 * 外壳形态是主题们认下的约定,不要动:`pre.code-block-wrapper`、工具条在 pre 里面、语言写在
 * `pre[data-language]`。按这个形态写的主题(本仓的 vanblog、第三方的 DreamCat 都用正则认它)
 * 会把工具条换成自己的;形态一变,它们的代码块样式和复制就断。`<div>` 进 `<pre>` 不合
 * HTML 内容模型,但各浏览器解析一致(实测 `pre > div` 是 pre 的子节点,不会被强制闭合),
 * 想要合规外壳的主题在渲染后自己挪。
 *
 * - 复制按钮是真 `<button>`(上游 0a467331):键盘 Enter / 空格能触发,读屏有名称。
 *   点击行为不在这里绑,由渲染方在客户端绑(`../code-copy.ts` 有现成的取码与反馈)。
 * - 行号不进文本:每行只是多一层 `.code-line[data-line]`,行间换行保留。行号列由主题 CSS 画
 *   (见 `./code-block-lines.ts`),没有那段样式的主题看到的还是原来的代码。
 * - mermaid 块(主题自己渲染成图)不动,保持 `<pre><code class="language-mermaid">`。
 */
export function rehypeCodeBlock() {
  return (tree: Root) => {
    visit(tree, "element", (node, index, parent) => {
      const el = node as Element;
      if (el.tagName === "code") {
        // 行内代码;代码块里的 code 父节点是 pre。
        if ((parent as Element | null)?.tagName !== "pre") addClass(el, "code-inline");
        return;
      }
      if (el.tagName !== "pre") return;
      const code = el.children.find(
        (c): c is Element => c.type === "element" && c.tagName === "code"
      );
      if (!code || languageOf(el, code) === "mermaid") return;
      code.children = wrapChildrenWithLineNumbers(code.children);
      // 类名整体替换,和此前一致:按旧形态写的主题靠 `class="code-block-wrapper"` 原样匹配。
      el.properties.class = "code-block-wrapper";
      el.children = [header(displayLanguage(languageOf(el, code))), ...el.children];
    });
  };
}

/** 代码块的语言。shiki 不在 `<code>` 上留 `language-*` 类,只写在 `<pre data-language>`;bytemd(highlight.js)反过来。两处都看。 */
function languageOf(pre: Element, code: Element): string {
  const fromCode = classList(code).find((c) => c.startsWith("language-"));
  const fromPre = pre.properties.dataLanguage;
  return fromCode?.slice("language-".length) ?? (typeof fromPre === "string" ? fromPre : "");
}

/** 工具条上显示的语言。没写语言的代码块 shiki 记成 plaintext,不必显示。 */
function displayLanguage(lang: string): string {
  return lang === "plaintext" ? "" : lang;
}

function header(lang: string): Element {
  return {
    type: "element",
    tagName: "div",
    properties: {
      class: "code-header",
      style:
        "display:flex;justify-content:flex-end;padding:2px 8px;font-size:12px;" +
        "color:var(--text-muted,var(--color-text-muted,#6f7177))",
    },
    children: [
      {
        type: "element",
        tagName: "span",
        properties: { class: "code-lang" },
        children: [{ type: "text", value: lang }],
      },
      {
        type: "element",
        tagName: "button",
        properties: {
          type: "button",
          class: "code-copy-btn",
          ariaLabel: "复制代码",
          title: "复制代码",
          style: "cursor:pointer;margin-left:8px",
        },
        children: [{ type: "text", value: "复制" }],
      },
    ],
  };
}
