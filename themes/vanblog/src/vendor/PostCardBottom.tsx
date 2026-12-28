/* UPSTREAM: packages/website/components/PostCard/bottom.tsx@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * UPSTREAM: packages/website/utils/getArticlePath.ts@4b488500be8100b19772ec00d8315f343a6ac21e
 * UPSTREAM: packages/website/utils/encode.ts@4b488500be8100b19772ec00d8315f343a6ac21e
 * UPSTREAM: packages/website/components/Link/tools.ts@4b488500be8100b19772ec00d8315f343a6ac21e
 * SEAM: next/link → <a> + withBase;utils/getArticlePath、utils/encode、
 * Link/tools getTarget 内联(逐字符同式)。上游 fix → 对本文件 apply patch。
 * 2026-12-09 跟进上游 81b868f4(727034f8:标签前加价签图标,链接带 data-article-tag)。
 */
import { useMemo } from "react";
import { withBase } from "../lib/base";

const encodeQuerystring = (s: string) => {
  if (!s) {
    return "";
  }
  return s
    .replace(/%/g, "%25")
    .replace(/#/g, "%23")
    .replace(/\//g, "%2F")
    .replace(/\?/g, "%3F");
};

const getTarget = (newTab: boolean) => (newTab ? "_blank" : "_self");

const getArticlePath = (article: { id: number | string; pathname?: string }) =>
  `${article.pathname ? article.pathname : article.id}`;

const TAG_ICON_SIZE = 16;

/** 文章底部每个标签前面的价签图形(纯装饰)。 */
export function ArticleTagIcon() {
  return (
    <svg
      data-tag-icon
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={TAG_ICON_SIZE}
      height={TAG_ICON_SIZE}
      fill="currentColor"
      className="mr-0.5 flex-shrink-0 fill-current"
    >
      <path d="M21.41 11.58l-9-9A1.99 1.99 0 0010.99 2H4a2 2 0 00-2 2v7c0 .55.22 1.05.59 1.42l9 9a2 2 0 002.83 0l7-7a2 2 0 00-.01-2.84zM5.5 7C4.67 7 4 6.33 4 5.5S4.67 4 5.5 4 7 4.67 7 5.5 6.33 7 5.5 7z" />
    </svg>
  );
}

export function PostBottom(props: {
  type: "overview" | "article" | "about";
  lock: boolean;
  tags?: string[];
  next?: { id: number | string; title: string; pathname?: string };
  pre?: { id: number | string; title: string; pathname?: string };
  openArticleLinksInNewWindow: boolean;
}) {
  const show = useMemo(() => {
    if (props.type == "article" && !props.lock) {
      return true;
    }
    return false;
  }, [props]);
  return show ? (
    <div className="mt-4">
      {props.tags && props.tags.length > 0 && (
        <div className="text-sm flex-wrap text-gray-500 flex justify-center space-x-2 select-none dark:text-dark">
          {props.tags.map((tag) => (
            <div key={`article-tag-${tag}`}>
              <a
                href={withBase(`/tag/${encodeQuerystring(tag)}`)}
                target={getTarget(props.openArticleLinksInNewWindow)}
                data-article-tag={tag}
              >
                <div className="inline-flex items-center border-b border-white hover:border-gray-500 dark:border-dark dark:hover:border-gray-300 dark:hover:text-gray-300">
                  <ArticleTagIcon />
                  {tag}
                </div>
              </a>
            </div>
          ))}
        </div>
      )}
      <hr className="mt-3 border-gray-200 dark:border-hr-dark" />
      <div className="flex justify-between text-sm mt-2 whitespace-nowrap overflow-hidden ">
        <div className="" style={{ maxWidth: "50%" }}>
          {props.pre?.id && (
            <a
              href={withBase(`/post/${getArticlePath(props.pre)}`)}
              target={getTarget(props.openArticleLinksInNewWindow)}
            >
              <div
                style={{ whiteSpace: "break-spaces" }}
                className="dark:text-dark dark:border-dark dark-border-hover border-b pb border-dashed hover:border-gray-800 border-white hover:text-gray-800"
              >{`< ${props.pre?.title}`}</div>
            </a>
          )}
        </div>
        <div className="" style={{ maxWidth: "50%" }}>
          {props.next?.id && (
            <a
              href={withBase(`/post/${getArticlePath(props.next)}`)}
              target={getTarget(props.openArticleLinksInNewWindow)}
            >
              <div
                style={{ whiteSpace: "break-spaces" }}
                className="dark:text-dark dark:border-dark  dark-border-hover border-b pb border-dashed hover:border-gray-800 border-white hover:text-gray-800"
              >{`${props.next?.title} >`}</div>
            </a>
          )}
        </div>
      </div>
    </div>
  ) : null;
}
