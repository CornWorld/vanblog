/// <reference path="../../pb_data/types.d.ts" />

// ============================================================================
// Vanblog JSVM hook helper declarations
// ============================================================================
//
// 此文件提供 IDE 补全(TypeScript 姿态),不是运行时代码。
//
// pb 原生 API($app、Record、Collection、routerAdd、cronAdd、
// onRecordAfterCreateSuccess ...)全部声明在 PocketBase 自带的 types.d.ts 里,
// 由文件头那条引用带进来。这里不要重复声明,同名会冲突($app 就在 types.d.ts
// 里,这里曾经又声明过一次)。
//
// types.d.ts 由 jsvm 插件在每次启动时写进数据目录:从 vault/ 起服务是
// vault/pb_data/,镜像里是 /pb_data/,和本文件的相对位置相同,所以同一条引用
// 两边都解析得到。没起过服务时用 `go run ./cmd/pbtypes` 生成;没有这份文件时,
// 引用了本文件的 hook 会报找不到 pb_data/types.d.ts。
//
// Legacy $vanblog plugin helpers were removed with the Moments/Bookmarks
// fragment compatibility layer. Keep this file focused on shared Vanblog data
// shapes used by core hooks.

// ---------------------------------------------------------------------------
// vanblog 特有的 collection 字段类型(简化版,用于 DynamicModel)
// ---------------------------------------------------------------------------

/** posts 表记录的常用字段。 */
interface VanblogPost {
  id: string;
  title: string;
  content: string;
  status: "draft" | "published" | "hidden";
  pathname: string;
  tags: string[];
  category: string;
  author: string;
  private: boolean;
  password: string;
  copyright: string;
  viewCount: number;
  visitedCount: number;
  deleted: boolean;
  oldId: number;
  top: number;
  created: string;
  updated: string;
}

/** site 表(单行)的常用字段。 */
interface VanblogSite {
  siteName: string;
  siteDesc: string;
  author: string;
  baseUrl: string;
  palette: string;
  activeTheme: string;
  commentsProvider: "disabled" | "artalk" | "external";
  revisionsEnabled: boolean;
  revisionsRetention: number;
  httpsRedirect: boolean;
  allowedDomains: string[];
  routing: VanblogRouteRule[];
  nav: VanblogNavItem[];
  links: VanblogLinkItem[];
  socials: VanblogSocialItem[];
  rewards: VanblogRewardItem[];
}

/** site.routing 中的单条路由规则。 */
interface VanblogRouteRule {
  id: string;
  type: "proxy" | "redirect" | "rewrite" | "block";
  from: string;
  to: string;
  code?: number;
  headers?: Record<string, string>;
  stripPathPrefix?: string;
}

interface VanblogNavItem {
  name: string;
  value: string;
  level: number;
}

interface VanblogLinkItem {
  name: string;
  url: string;
  desc?: string;
  logo?: string;
}

interface VanblogSocialItem {
  type: "github" | "twitter" | "email" | "rss" | string;
  value: string;
}

interface VanblogRewardItem {
  name: string;
  value: string;
}

/** visits 表的字段。 */
interface VanblogVisit {
  date: string;
  path: string;
  views: number;
  uniques: number;
  post: string;
  lastVisitedAt: string;
}

/** audits 表的字段。 */
interface VanblogAudit {
  actor: string;
  action: string;
  target: string;
  result: "success" | "failure";
  detail: Record<string, any>;
  ip: string;
  userAgent: string;
}
