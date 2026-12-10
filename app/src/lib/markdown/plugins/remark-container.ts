import { visit } from "unist-util-visit";
import type { Root } from "mdast";

/**
 * Remark plugin: transforms :::tip / :::warning / :::info / :::danger
 * container directives into div containers.
 * REQUIRES remark-directive loaded BEFORE this plugin.
 *
 * 标题段落带类型类(`<p class="custom-container-title tip">提示</p>`),主题按类型配图标和
 * 配色时用得上。自己写标题用 `:::tip{title="自己写的标题"}`:只换标题文字,类型类还是 tip。
 * `:::tip 自己写的标题` 这种空格写法解析器不认,整段按普通文字输出。
 */
export function remarkContainer() {
  const titles: Record<string, string> = {
    note: "注",
    info: "相关信息",
    warning: "注意",
    danger: "警告",
    tip: "提示",
  };
  return (tree: Root) => {
    visit(tree, (n: unknown) => {
      const node = n as {
        type: string;
        name?: string;
        attributes?: Record<string, unknown>;
        data?: Record<string, unknown>;
        children?: unknown[];
      };
      if (node.type !== "containerDirective") return;
      const type = node.name || "";
      const title = (node.attributes?.title as string) || titles[type] || type;
      node.data = node.data || {};
      node.data.hName = "div";
      node.data.hProperties = {
        class: "custom-container " + type,
      };
      (node.children ??= [] as unknown[]).unshift({
        type: "paragraph",
        data: { hProperties: { class: ("custom-container-title " + type).trim() } },
        children: [{ type: "text", value: title }],
      });
    });
  };
}
