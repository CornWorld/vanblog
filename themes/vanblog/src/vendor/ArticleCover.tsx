/* UPSTREAM: packages/website/components/ArticleCover/index.tsx@3a94e2a0cc0568ae655654dc8d1d7a5b23b012ed
 * SEAM: vendor-import-paths(../../utils/articleCover → ./articleCover);其余逐字。
 * Tailwind v4 审计: -mt-4/-mx-1/sm:-mx-3/md:-mt-6/md:-mx-5/mb-4/overflow-hidden/
 * block/w-full/max-h-80/object-cover 均与 v3 等价,无废弃或默认色变更。
 * 上游 fix → 对本文件 apply patch。
 */
import { normalizeArticleCover } from "./articleCoverUtils";

export const ARTICLE_COVER_ATTR = "data-article-cover";

export default function ArticleCover(props: {
  src?: string | null;
  alt?: string;
}) {
  const src = normalizeArticleCover(props.src);
  if (!src) return null;
  return (
    <div
      className="article-cover -mt-4 -mx-1 sm:-mx-3 md:-mt-6 md:-mx-5 mb-4 overflow-hidden"
      data-article-cover
    >
      <img
        src={src}
        alt={props.alt || ""}
        className="block w-full max-h-80 object-cover"
      />
    </div>
  );
}
