import { visit } from "unist-util-visit";
import type { Element, ElementContent, Root } from "hast";
import { addClass, classList } from "./class-names";

/**
 * Rehype plugin: 页内锚点不另开标签页;标题补 `data-id`、`markdown-heading` 类和永久链接。
 *
 * 标题:
 *   <h2 id="<slug>" data-id="<slug>" class="markdown-heading">正文<a class="heading-permalink" href="#<slug>" title="正文">#</a></h2>
 *
 * - `id` 是 Astro 按标题文字分配的 slug。Astro 自己那一遍排在用户插件之后,这里拿不到,
 *   所以 `config.ts` 把 Astro 的 `rehypeHeadingIds` 提前排在本插件前面。没有 id 的标题
 *   无从锚定,原样不动(后台编辑器预览里就没有)。
 * - `data-id` 与 `id` 相同:点击标题改 hash、目录定位都按它。
 * - 永久链接是上游 c6959ea6 的形态;`title` 用标题的可见文字。已经带永久链接的标题不重复加。
 * - 脚注列表的隐藏标题(`class="sr-only"` / `id="footnote-label"`)是给读屏的:不进目录,
 *   也不加永久链接,整段不动(上游 isFootnotesHeading)。
 *
 * 链接:外链和站内路径加 `target="_blank"` + `rel="noopener noreferrer"`;href 以 `#` 开头的
 * 页内锚点(脚注引用、回跳、手工目录)不加——加了的话点一下脚注就多开一个同页标签(上游 a71d825f)。
 */
export interface RehypeEnhanceOptions {
  /** 标题末尾加永久链接。后台编辑器预览关掉:预览里用不上,点了还会改后台页面的 hash。 */
  permalink?: boolean;
}

const HEADING = /^h[1-6]$/;
const FOOTNOTE_LABEL_IDS = new Set(["footnote-label", "user-content-footnote-label"]);

export function rehypeEnhance(options: RehypeEnhanceOptions = {}) {
  const withPermalink = options.permalink ?? true;
  return (tree: Root) => {
    visit(tree, "element", (node) => {
      const el = node as Element;
      if (HEADING.test(el.tagName)) return enhanceHeading(el, withPermalink);
      if (el.tagName === "a") enhanceLink(el);
    });
  };
}

function enhanceHeading(node: Element, withPermalink: boolean): void {
  if (isFootnotesHeading(node)) return;
  const id = node.properties.id;
  if (typeof id !== "string" || !id) return;
  node.properties.dataId = id;
  addClass(node, "markdown-heading");
  if (withPermalink && !hasPermalink(node)) {
    node.children.push({
      type: "element",
      tagName: "a",
      properties: {
        class: "heading-permalink",
        href: `#${encodeURIComponent(id)}`,
        title: visibleText(node),
      },
      children: [{ type: "text", value: "#" }],
    });
  }
}

function enhanceLink(node: Element): void {
  const href = node.properties.href;
  if (typeof href === "string" && href.startsWith("#")) return;
  node.properties.target = "_blank";
  node.properties.rel = "noopener noreferrer";
}

function isFootnotesHeading(node: Element): boolean {
  const id = node.properties.id;
  return (typeof id === "string" && FOOTNOTE_LABEL_IDS.has(id)) || classList(node).includes("sr-only");
}

function hasPermalink(node: Element): boolean {
  return node.children.some(
    (child) => child.type === "element" && child.tagName === "a" && classList(child).includes("heading-permalink")
  );
}

/**
 * 标题的可见文字:拼上所有文本后代。已有的永久链接不算;KaTeX 的 MathML 副本不算
 * (里面还带一份 TeX 原文,算进去就是三份拼在一起)。
 */
function visibleText(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return "";
  if (classList(node).includes("katex-mathml")) return "";
  if (node.tagName === "a" && classList(node).includes("heading-permalink")) return "";
  return node.children.map(visibleText).join("");
}
