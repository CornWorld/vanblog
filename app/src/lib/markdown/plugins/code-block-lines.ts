import type { Element, ElementContent } from "hast";

/**
 * 代码块行标记:把 `<code>` 的子节点按行包起来,每行一个 `.code-line`,`data-line` 是行号。
 *
 * 行号不是文本。要不要显示、长什么样由主题 CSS 决定:
 *
 *   .code-line { display: flex; }
 *   .code-line::before { content: attr(data-line); …行号列的样式… }
 *   .code-line-content { flex: 1; min-width: 0; }
 *
 * 没有这段样式的场合(没跟进的第三方主题、RSS 阅读器)拿到的还是原来的代码:行与行之间的
 * 换行原样保留,选中复制、脚本取 `textContent` 都不带行号。做法参照上游
 * mereithhh/vanblog 95ae35e0(`components/Markdown/codeBlockLines.ts`),那边每行输出一个
 * 带文本的 `.code-line-number` 并去掉行间换行,离了主题 CSS 就不成形,这里没有照搬。
 *
 * 输出形态(行间换行文本节点保留,末尾不留):
 *   <span class="code-line" data-line="1"><span class="code-line-content">…</span></span>
 *   "\n"
 *   <span class="code-line" data-line="2"><span class="code-line-content">…</span></span>
 */

export const CODE_LINE_CLASS = "code-line";
export const CODE_LINE_CONTENT_CLASS = "code-line-content";

function cloneWithChildren(node: Element, children: ElementContent[]): Element {
  return { ...node, properties: { ...node.properties }, children };
}

function splitChildrenByLinesRaw(children: ElementContent[]): ElementContent[][] {
  const lines: ElementContent[][] = [[]];
  for (const child of children) {
    if (child.type === "text") {
      child.value.split("\n").forEach((part, index) => {
        if (index > 0) lines.push([]);
        if (part) lines[lines.length - 1].push({ type: "text", value: part });
      });
    } else if (child.type === "element") {
      const nested = splitChildrenByLinesRaw(child.children);
      nested.forEach((line, index) => {
        if (index > 0) lines.push([]);
        if (line.length > 0) {
          lines[lines.length - 1].push(cloneWithChildren(child, line));
        } else if (index === 0 || index < nested.length - 1) {
          lines[lines.length - 1].push(cloneWithChildren(child, [{ type: "text", value: "" }]));
        }
      });
    } else {
      lines[lines.length - 1].push(child);
    }
  }
  return lines;
}

/**
 * 把一组子节点按行分组:文本里的换行开启新行;跨行的元素按行克隆成多份,样式跟着走。
 * 换行本身不保留。只在最外层移除源码结尾换行带来的末尾空行,内部递归保留行分隔。
 */
export function splitChildrenByLines(children: ElementContent[]): ElementContent[][] {
  const lines = splitChildrenByLinesRaw(children);
  if (lines.length > 1 && lines[lines.length - 1].length === 0) {
    lines.pop();
  }
  return lines;
}

function span(className: string, children: ElementContent[], extra: Record<string, unknown> = {}): Element {
  return { type: "element", tagName: "span", properties: { class: className, ...extra }, children };
}

/** 每行包成一个 `.code-line`(行内容在 `.code-line-content` 里),行与行之间补回一个换行。 */
export function wrapChildrenWithLineNumbers(children: ElementContent[]): ElementContent[] {
  const out: ElementContent[] = [];
  splitChildrenByLines(children).forEach((line, index) => {
    if (index > 0) out.push({ type: "text", value: "\n" });
    const content = line.length ? line : [{ type: "text" as const, value: "" }];
    out.push(span(CODE_LINE_CLASS, [span(CODE_LINE_CONTENT_CLASS, content)], { dataLine: String(index + 1) }));
  });
  return out;
}
