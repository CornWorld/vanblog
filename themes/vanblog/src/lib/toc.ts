/**
 * TOC 辅助：从渲染后的 Markdown HTML 提取标题，供侧栏目录与页面判断共用。
 * 集中一处、类型化，避免在原版里 `hasToc`（utils）与组件内联解析各自为政。
 *
 * 跟进上游 81b868f4 的三条（09fd3faa 公式标题 / c6959ea6 标题永久链接 / 上游
 * isFootnotesHeading 跳过脚注标题），按平台形态落地——平台的标题在服务端已渲染完
 * （KaTeX 已出 HTML、标题带唯一 id），所以这里是对 HTML 取材，不是对 markdown：
 * - 带公式的标题：KaTeX 会同时输出 MathML 副本（含 TeX 原文的 annotation）和可见
 *   HTML。只取可见那份，否则目录文案是三份拼在一起（如「E=mc2E=mc^2E=mc2」）。
 * - 脚注标题（id=footnote-label，class=sr-only）不进目录：它是给读屏的，上游同样跳过。
 * - 标题末尾的永久链接（.heading-permalink，平台管线输出）不算进文案。
 */

export type TocTag = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

export interface TocItem {
  id: string;
  tag: TocTag;
  /** 纯文本：去标签、去 KaTeX 的 MathML 副本。 */
  text: string;
  /** 1–6，对应 h1–h6。 */
  level: number;
  /** 可见标签的富文本（保留 KaTeX 渲染结果、行内代码等）；没有标记需要保留时省略。 */
  html?: string;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x3c;/gi, '<')
    .replace(/&#x3e;/gi, '>');
}

/** 删除带某类名的 `<span>` 整棵子树。子树里有嵌套 span，按开闭标签配对，不能用非贪婪正则。 */
function removeSpanSubtrees(html: string, classToken: string): string {
  const token = new RegExp(`class="[^"]*\\b${classToken}\\b[^"]*"`);
  const tag = /<span\b[^>]*>|<\/span>/g;
  for (;;) {
    tag.lastIndex = 0;
    let start = -1;
    let end = -1;
    let depth = 0;
    let m: RegExpExecArray | null;
    while ((m = tag.exec(html)) !== null) {
      if (start === -1) {
        if (m[0] !== '</span>' && token.test(m[0])) {
          start = m.index;
          depth = 1;
        }
      } else if (m[0] === '</span>') {
        depth -= 1;
        if (depth === 0) {
          end = m.index + m[0].length;
          break;
        }
      } else {
        depth += 1;
      }
    }
    if (start === -1 || end === -1) return html;
    html = html.slice(0, start) + html.slice(end);
  }
}

/** 上游 isFootnotesHeading：remark-rehype 给脚注列表加的隐藏标题。 */
function isFootnotesHeading(id: string, cls: string): boolean {
  return id === 'footnote-label' || id === 'user-content-footnote-label' || cls.split(/\s+/).includes('sr-only');
}

/**
 * 从渲染后的 HTML 提取带 `id` 的 h1–h6 标题（markdown 管线的标题锚点）。
 * @returns 按文档顺序排列的标题列表；无标题时为空数组。
 */
export function extractHeadings(html: string): TocItem[] {
  const items: TocItem[] = [];
  // 收尾标签用反向引用，避免 h2 的内容里嵌了别的标题标签时跨块匹配。
  const re = /<(h[1-6])\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;

  while ((match = re.exec(html)) !== null) {
    const tag = match[1].toLowerCase() as TocTag;
    const attrText = match[2];
    const attr = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(attrText)?.[1] ?? '';
    const id = attr('id');
    if (!id || isFootnotesHeading(id, attr('class'))) continue;

    const withoutPermalink = match[3].replace(/<a\b[^>]*\bheading-permalink\b[^>]*>[\s\S]*?<\/a>/g, '');
    const visible = removeSpanSubtrees(withoutPermalink, 'katex-mathml');
    const text = decodeEntities(visible.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const hasMarkup = /<[a-z][^>]*>/i.test(visible);
    items.push({
      id: decodeEntities(id),
      tag,
      text,
      level: Number(tag[1]),
      ...(hasMarkup ? { html: visible } : {}),
    });
  }

  return items;
}

/** 文章是否含可生成目录的标题（h1–h6 带 id，脚注标题不算）。 */
export function hasHeadings(html: string): boolean {
  // 前面要求空白:`\bid=` 会连 data-id 一起匹配到。
  return /<h[1-6][^>]*\sid="(?!user-content-footnote-label"|footnote-label")/.test(html);
}
