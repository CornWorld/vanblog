/**
 * 首页 / 分页页共享数据加载（原版 getIndexPageProps / getPagePagesProps 语义）。
 * index 与 /page/[p] 唯一差异是页码，取数与概览渲染统一在此。
 */
import { safe } from '@vanblog/sdk';
import type { VanblogClient, PostExpand } from '@vanblog/sdk';
import { renderMarkdown } from '@vanblog/base/lib/markdown/renderer';
import { articleOverviewMarkdown } from '../vendor/articleExcerpt';
import { upstreamDom } from './upstreamMarkdown';

export interface HomeFeed {
  loadError: boolean;
  posts: PostExpand[];
  totalItems: number;
  totalPages: number;
  /** 每篇文章的概览 HTML（与 posts 按下标对齐） */
  overviews: string[];
  /** 加密卡提示 HTML（上游 PostCard calContent 内联字符串过 Markdown 渲染） */
  encryptedHtml: string;
  /** keywords = 分类名 + 标签名去重（原版 getArticlesKeyWord） */
  keywords: string;
}

export async function loadHomeFeed(
  pb: VanblogClient,
  page: number,
  perPage = 5,
): Promise<HomeFeed> {
  const { data: result, error } = await safe(
    // 原版首页不传排序 → 服务端默认置顶优先（-top,-created）
    () => pb.vanblog.posts.listPublished(page, perPage, { expand: 'category,tags', sort: '-top,-created' }),
    'home',
  );
  const posts = result?.items ?? [];
  const totalItems = result?.totalItems ?? posts.length;
  const totalPages = result?.totalPages ?? 1;

  const keywords = Array.from(
    new Set(
      posts.flatMap((p) =>
        [p.expand?.category?.name, ...(p.expand?.tags ?? []).map((t) => t.name)].filter(Boolean),
      ) as string[],
    ),
  ).join(',');

  // 首页概览：渲染真实 Markdown（原版 PostCard type="overview"，截到 <!-- more -->）。
  const overviews = await Promise.all(
    posts.map(async (post) => {
      const md = post.content || '';
      // 对齐上游 4b4c28ad(#410):有 <!-- more --> 按标记截;无标记按 50 字预算截并补全跨界行内链接/图片
      const overviewMd = articleOverviewMarkdown(md);
      if (!overviewMd.trim()) return '';
      try {
        const { code } = await renderMarkdown(overviewMd);
        return upstreamDom(code);
      } catch (e) {
        console.error('[home] overview render:', e);
        return '';
      }
    }),
  );

  // 上游加密提示字符串逐字(含反引号 → <code>)
  let encryptedHtml = '';
  try {
    const enc = await renderMarkdown('该文章已加密，点击 `阅读全文` 并输入密码后方可查看。');
    encryptedHtml = enc.code;
  } catch { /* 渲染失败回落空串 */ }

  return { loadError: !!error, posts, totalItems, totalPages, overviews, encryptedHtml, keywords };
}
