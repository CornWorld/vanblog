/* UPSTREAM: packages/website/components/ArticleList/index.tsx@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * UPSTREAM: packages/website/utils/getArticlePath.ts@4b488500be8100b19772ec00d8315f343a6ac21e
 * UPSTREAM: packages/website/components/Link/tools.ts@4b488500be8100b19772ec00d8315f343a6ac21e
 * SEAM: 1) next/link → <a>(MPA 整页导航);2) 上游 /post/{pathname||id} → 平台
 * /post/{id}(对齐上游文章路由形态);3) 上游 Article 类型 → seams/search.ts SearchHit
 * (仅消费 id/title/createdAt,与上游用到的字段一致);4) utils/getArticlePath、
 * Link/tools getTarget 内联(一行表达式)。dayjs 日期格式原样。
 * 2026-12-09 跟进到上游 81b868f4(2a5ea69:itemAttr,搜索弹窗用它标记结果链接)。
 * 上游 fix → 对本文件 apply patch。
 */
import dayjs from "dayjs";
import { withBase } from "../lib/base"; // SEAM: 站内链接带主题 base 前缀
import { splitHighlightSegments } from "../lib/searchHighlight";
import type { SearchHit } from "./seams/search";

function HighlightedText(props: { text: string; query?: string }) {
  if (!props.query) return <>{props.text}</>;
  const segments = splitHighlightSegments(props.text, props.query);
  return (
    <>
      {segments.map((seg, idx) =>
        seg.match ? (
          <mark
            key={idx}
            className="bg-[var(--accent)]/15 text-[var(--accent)] font-medium rounded-xs px-0.5"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        )
      )}
    </>
  );
}

export default function ArticleList(props: {
  articles: SearchHit[];
  showYear?: boolean;
  openArticleLinksInNewWindow: boolean;
  onClick?: () => void;
  /** Optional data-* attr on each result <a>, used by the search dialog. */
  itemAttr?: string;
  /** Optional search query to highlight in titles and render matching summary snippets. */
  highlightQuery?: string;
}) {
  return (
    <div className="space-y-2" onClick={props.onClick}>
      {props.articles.map((article) => (
        <a
          href={withBase(`/post/${(article.path || article.id).replace(/^\//, "")}`)}
          key={article.id}
          target={props.openArticleLinksInNewWindow ? "_blank" : "_self"}
          rel={props.openArticleLinksInNewWindow ? "noreferrer" : undefined}
          {...(props.itemAttr ? { [props.itemAttr]: "" } : {})}
        >
          <div className="dark:border-dark-2 dark:hover:border-nav-dark-light flex items-start border-b pb-1.5 border-dashed cursor-pointer group border-gray-200 hover:border-gray-400 ">
            <div className="text-gray-400 grow-0 shrink-0 text-sm pt-0.5 group-hover:text-gray-600 dark:text-dark-400 dark:group-hover:text-dark-light">
              {dayjs(article.createdAt).format(
                props.showYear ? "YYYY-MM-DD" : "MM-DD"
              )}
            </div>
            <div className="ml-2 md:ml-4 grow shrink min-w-0 overflow-hidden">
              <div className="text-base text-gray-600 group-hover:text-gray-800 dark:text-dark dark:group-hover:text-dark">
                <HighlightedText text={article.title} query={props.highlightQuery} />
              </div>
              {props.highlightQuery && article.summary && (
                <p className="mt-0.5 text-xs text-[var(--text-muted)] line-clamp-2 leading-relaxed">
                  <HighlightedText text={article.summary} query={props.highlightQuery} />
                </p>
              )}
            </div>
          </div>
        </a>
      ))}
    </div>
  );
}
