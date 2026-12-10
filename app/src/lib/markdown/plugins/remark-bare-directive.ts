import { SKIP, visit } from "unist-util-visit";
import type { Root } from "mdast";

/**
 * Remark plugin: 处置行内/叶子指令的渲染与还原。
 * REQUIRES remark-directive loaded BEFORE this plugin.
 *
 * remark-directive 4 起,指令名只要求不是空白和标点。正文里 `注意:这是正文`、`时间 12:30 出发`
 * 的 `:这是正文`、`:30` 都会被解析成 text directive;3.x 只认 ASCII 字母开头的名字,
 * `abc:def` 同样会丢。规则:
 * - 名字非 ASCII 字母开头(CJK、数字等,正文口吻):无论有没有 `[内容]`,都按原文还原成文字。
 *   `结论:见[^2]的推论` 里 `:见[^2]` 若放行,脚注会被默认 handler 渲成块级 <div> 吃掉。
 * - 名字是 ASCII 词但没有内容(`:name`、`:name[]`、`:name{}`):同样按原文还原,
 *   还原值从 position 在源文上切片,保住 `[]`/`{}`。叶子指令包成段落(块级位置不能落裸文本)。
 * - 名字是 ASCII 词且有内容:给渲染规则——行内指令渲为 <span> 并映射 attributes
 *   (id/class 等进 hProperties),叶子指令渲为 <div>;不给规则时 mdast-util-to-hast
 *   把未知节点一律渲 <div>,在段落里会被 rehypeRaw 的 HTML 解析切碎。
 * 容器指令(`:::`)不归这里管,由 remark-container 处理。
 */
type DirectiveNode = {
  type: string;
  name?: string;
  attributes?: Record<string, string | string[]>;
  children?: unknown[];
  data?: { hName?: string; hProperties?: Record<string, unknown>; [key: string]: unknown };
  position?: Root["position"];
};

function sourceText(node: DirectiveNode, fileValue: string): string | null {
  const start = node.position?.start?.offset;
  const end = node.position?.end?.offset;
  if (typeof start !== "number" || typeof end !== "number") return null;
  return fileValue.slice(start, end);
}

function toHProperties(attributes: Record<string, string | string[]> | undefined): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(attributes ?? {})) {
    if (k === "class") props.className = Array.isArray(v) ? v.join(" ") : v;
    else props[k] = v;
  }
  return props;
}

export function remarkBareDirective() {
  return (tree: Root, file: { value?: unknown }) => {
    const fileValue = String(file.value ?? "");
    visit(tree, ["textDirective", "leafDirective"], (n, index, parent) => {
      if (index === undefined || !parent) return;
      const node = n as unknown as DirectiveNode;
      const name = node.name ?? "";
      const hasChildren = (node.children?.length ?? 0) > 0;
      const asciiName = /^[A-Za-z]/.test(name);

      if (asciiName && hasChildren) {
        node.data = {
          ...(node.data ?? {}),
          hName: node.type === "textDirective" ? "span" : "div",
          hProperties: toHProperties(node.attributes),
        };
        return;
      }

      // 还原成字面文本:优先按 position 切源文(保住 []/{} 与里面的脚注/链接原文),
      // 切不到时退回 `:name` 拼装。非 ASCII 名带 [链接文字] 时,parser 把紧随的
      // `(url)` 拆成 text "(" + GFM 自动链接残片,须把残片源文一并吞进字面文本,
      // 否则 url 与其后的正文会被自动链接重解析成乱码链接。
      let value = sourceText(node, fileValue) ?? (node.type === "textDirective" ? ":" : "::") + name;
      let consume = 0;
      if (node.type === "textDirective" && !asciiName) {
        const n1 = parent.children[index + 1] as unknown as DirectiveNode | undefined;
        const n2 = parent.children[index + 2] as unknown as DirectiveNode | undefined;
        const s1 = n1?.type === "text" ? sourceText(n1, fileValue) : null;
        const s2 = n2?.type === "link" ? sourceText(n2, fileValue) : null;
        if (s1?.startsWith("(") && s2 && /^(?:https?:\/\/|www\.)/.test(s2)) {
          value += s1 + s2;
          consume = 2;
        }
      }
      if (node.type === "leafDirective") {
        // 叶子指令在语法树里是块级节点,还原出来得是一段文字,不然裸文本落在 <p> 外面。
        parent.children[index] = {
          type: "paragraph",
          children: [{ type: "text", value, position: node.position }],
        };
        return [SKIP, index];
      }
      // 行内指令:左右已经是文本节点就并进去,不留一串相邻的文本节点。
      const prev = parent.children[index - 1];
      const next = parent.children[index + 1];
      if (prev && prev.type === "text") {
        (prev as { value: string }).value += value;
        parent.children.splice(index, 1 + consume);
      } else if (next && next.type === "text" && consume === 0) {
        (next as { value: string }).value = value + (next as { value: string }).value;
        parent.children.splice(index, 1);
      } else {
        parent.children[index] = { type: "text", value, position: node.position };
        if (consume > 0) parent.children.splice(index + 1, consume);
      }
      return [SKIP, index];
    });
  };
}
