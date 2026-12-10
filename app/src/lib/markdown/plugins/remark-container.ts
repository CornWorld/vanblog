import { visit } from "unist-util-visit";
import type { Root } from "mdast";

/**
 * Remark plugin: transforms :::tip / :::warning / :::info / :::danger
 * container directives into div containers.
 * REQUIRES remark-directive loaded BEFORE this plugin.
 *
 * 标题段落带类型类(`<p class="custom-container-title tip">提示</p>`),主题按类型配图标和
 * 配色时用得上。自己写标题两种写法等价:`:::tip{title="自己写的标题"}` 与
 * `:::tip 自己写的标题`(空格写法由 remarkContainerTitleSpace 在解析前展开为前者)。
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

/**
 * 把 `:::tip 自己写的标题` 空格写法展开成 `:::tip{title="自己写的标题"}`。
 * micromark 的容器语法只认 `:::name[label]{attrs}`,空格跟标题整段按普通文字输出,
 * 在 mdast 层无法可靠重建(标题行与正文行被 parser 粘在同一段落里),故在解析前对源文做
 * 行级展开并重解析。代码围栏(``` / ~~~)内部不展开。四个冒号的嵌套容器写法不支持展开。
 * 必须挂在 remarkPlugins 最前(remarkDirective 之前);transformer 返回新树替换旧树。
 */
export function expandContainerTitleSpacing(src: string): string {
  const lines = src.split("\n");
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const fenceMatch = lines[i].match(/^ {0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      fence = fence === marker ? null : fence ?? marker;
      continue;
    }
    if (fence) continue;
    const m = lines[i].match(/^(\s{0,3}:::)(\w[\w-]*)\s+(?![{\[])(.+?)\s*$/);
    if (m) {
      const title = m[2 + 1].replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      lines[i] = `${m[1]}${m[2]}{title="${title}"}`;
    }
  }
  return lines.join("\n");
}

export function remarkContainerTitleSpace(
  this: { parse: (value: string) => unknown },
) {
  const self = this;
  return (_tree: Root, file: { value?: unknown }) => {
    const src = String(file.value ?? "");
    const out = expandContainerTitleSpacing(src);
    if (out !== src) {
      file.value = out;
      return self.parse(out) as Root;
    }
  };
}
