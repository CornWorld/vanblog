import { SKIP, visit } from "unist-util-visit";
import type { Root } from "mdast";

/**
 * Remark plugin: 把「只有名字」的行内指令和叶子指令还原成字面文本。
 * REQUIRES remark-directive loaded BEFORE this plugin.
 *
 * remark-directive 4 起,指令名只要求不是空白和标点。正文里 `注意:这是正文`、`时间 12:30 出发`
 * 的 `:这是正文`、`:30` 都会被解析成既没有内容也没有属性的 text directive,默认渲染成一个空
 * <div>,冒号和后面的词一起没了。3.x 只认 ASCII 字母开头的名字,`abc:def` 同样会丢。
 * 平台没有行内指令和叶子指令的渲染规则,这两种只有名字的指令没有用处,一律按原文输出。
 * 带 `[内容]` 或 `{属性}` 的照旧,容器指令(`:::`)不归这里管。
 */
export function remarkBareDirective() {
  return (tree: Root) => {
    visit(tree, ["textDirective", "leafDirective"], (n, index, parent) => {
      if (index === undefined || !parent) return;
      const node = n as {
        type: string;
        name?: string;
        attributes?: Record<string, unknown>;
        children?: unknown[];
        position?: Root["position"];
      };
      if ((node.children?.length ?? 0) > 0) return;
      if (Object.keys(node.attributes ?? {}).length > 0) return;
      const value = (node.type === "textDirective" ? ":" : "::") + (node.name ?? "");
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
        parent.children.splice(index, 1);
      } else if (next && next.type === "text") {
        (next as { value: string }).value = value + (next as { value: string }).value;
        parent.children.splice(index, 1);
      } else {
        parent.children[index] = { type: "text", value, position: node.position };
      }
      return [SKIP, index];
    });
  };
}
