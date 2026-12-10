/* UPSTREAM: (平台文件,无上游对应)
 * SEAM: 平台自有(上游无对应;对应物是 WaLine 的 commentCount({el}))。
 * 文章卡上的评论数:SubTitle 里的 span.waline-comment-count[data-path]。
 * 接口是 Artalk v2 的 GET /api/v2/stats/page_comment?page_keys=a,b,c&site_name=<site>,
 * 响应 {"data":{"<page_key>":<数量>}},一次能带多个 page_key——同一页的卡片并成一次请求。
 * 此前请求的 /api/v2/stats?site=&path= 在 v2.10 里没有这个路由(404),计数一直填不上。
 * 取不到(网络错、形状不对)时显示「—」,不留加载中的省略号,也不回落成假 0。
 */

/** 一次请求带多少个 page_key。接口没声明上限,按 URL 长度保守切批。 */
const BATCH_SIZE = 50;

const PENDING_SELECTOR = '.waline-comment-count[data-path]:not([data-count-state])';

export function commentCountUrl(server: string, site: string, paths: string[]): string {
  const params = new URLSearchParams({ page_keys: paths.join(","), site_name: site });
  return `${server.replace(/\/+$/, "")}/api/v2/stats/page_comment?${params.toString()}`;
}

/** stats 响应 → page_key 到数量的表。形状不对就抛错,由调用方决定怎么显示。 */
export function parseCommentCounts(json: unknown): Map<string, number> {
  const data = (json as { data?: unknown } | null | undefined)?.data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error("stats 响应里没有 data");
  }
  const counts = new Map<string, number>();
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      counts.set(key, value);
    }
  }
  return counts;
}

/** 给 root 下还没查过的计数节点查 Artalk stats 并写入。同一个节点只查一次:
 *  查过就带 data-count-state(loading / filled / error),之后的调用跳过它。
 *  文章页由 CommentArtalk 调,列表页由 CommentCountFiller 调。 */
export function fillCommentCounts(server: string, site: string, root: ParentNode = document): void {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>(PENDING_SELECTOR));
  if (!nodes.length) return;
  nodes.forEach((node) => node.setAttribute("data-count-state", "loading"));

  const show = (node: HTMLElement, text: string, state: "filled" | "error") => {
    node.textContent = text;
    node.setAttribute("data-count-state", state);
  };

  for (let i = 0; i < nodes.length; i += BATCH_SIZE) {
    const batch = nodes.slice(i, i + BATCH_SIZE);
    // 同一篇文章的卡片在一页里出现多次(置顶 + 列表)时按 path 归并,只查一次
    const byPath = new Map<string, HTMLElement[]>();
    batch.forEach((node) => {
      const path = node.getAttribute("data-path") || "";
      byPath.set(path, [...(byPath.get(path) ?? []), node]);
    });

    fetch(commentCountUrl(server, site, [...byPath.keys()]))
      .then((r) => {
        if (!r.ok) throw new Error(`stats ${r.status}`);
        return r.json();
      })
      .then((json: unknown) => {
        const counts = parseCommentCounts(json);
        byPath.forEach((list, path) => {
          const count = counts.get(path);
          // 响应里没有这个 key:不猜,按取不到处理
          list.forEach((node) => show(node, count === undefined ? "—" : String(count), count === undefined ? "error" : "filled"));
        });
      })
      .catch(() => batch.forEach((node) => show(node, "—", "error")));
  }
}
