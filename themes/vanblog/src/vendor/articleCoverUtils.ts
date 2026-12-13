/* UPSTREAM: packages/website/utils/articleCover.ts@3a94e2a0cc0568ae655654dc8d1d7a5b23b012ed
 * SEAM: 无 — 逐字搬运(上游 #595 文章题头图规范化与分享图 URL 解析)。
 * 上游 fix → 对本文件 apply patch。
 */

export function normalizeArticleCover(cover?: string | null): string | undefined {
  if (typeof cover !== "string") return undefined;
  const trimmed = cover.trim();
  return trimmed ? trimmed : undefined;
}

export function resolveArticleCoverUrl(
  cover?: string | null,
  baseUrl?: string | null
): string | undefined {
  const src = normalizeArticleCover(cover);
  if (!src) return undefined;
  if (/^https?:\/\//i.test(src) || src.startsWith("data:")) {
    return src;
  }
  const base = typeof baseUrl === "string" ? baseUrl.trim() : "";
  if (!base) return src;
  try {
    const normalizedBase = /\/$/.test(base) ? base : `${base}/`;
    return new URL(src, normalizedBase).toString();
  } catch {
    return src;
  }
}

export type ShareImageMeta =
  | { property: string; content: string }
  | { name: string; content: string };

export function articleShareImageMeta(
  cover?: string | null,
  baseUrl?: string | null
): ShareImageMeta[] {
  const url = resolveArticleCoverUrl(cover, baseUrl);
  if (!url) return [];
  return [
    { property: "og:image", content: url },
    { name: "twitter:image", content: url },
    { name: "twitter:card", content: "summary_large_image" },
  ];
}
