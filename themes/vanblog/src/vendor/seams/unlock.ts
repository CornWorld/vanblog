/* UPSTREAM: (seam 文件,无上游对应;契约即本文件导出类型)
 * SEAM: 数据层。unlockPost → POST <主题前缀>/api/unlock;主题服务端路由
 * (src/pages/api/unlock.ts)转发平台 Go 解锁端点并复用平台 markdown 渲
 * 染/消毒管线。必须用 __VANBLOG_THEME_PREFIX__(assetsPrefix 同源):caddy
 * 把裸 /api/* 全量反代 pb,主题 SSR 端点只有经 /themes/<name>/api/* 才能落
 * 回 astro(2026-09-15 e2e:裸路径 404,浏览器解锁流全断)。
 * basePath 取当前页面 URL 的挂载前缀(根空间为空串),Go 层据此把解锁
 * cookie 的 Path 限定到真实页面 URL 上——两个 URL 空间都正确。
 * 上游 fix → 不涉及本文件。
 */
import type { NavItem } from "../MarkdownTocBar";
import type { ReadingStats } from "../../lib/readingTime";

export type UnlockTocItem = Omit<NavItem, "index">;

export type UnlockResult =
  | { ok: true; html: string; tocItems?: UnlockTocItem[]; readingStats?: ReadingStats }
  | { ok: false; message: string };

/** 服务端自有端点的响应形状(见 src/pages/api/unlock.ts),字段存在性运行时仍校验。 */
interface UnlockResponse {
  html?: unknown;
  tocItems?: unknown;
  readingStats?: unknown;
  message?: unknown;
}

function parseReadingStats(raw: unknown): ReadingStats | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.words === "number" && typeof rec.minutes === "number") {
    return { words: rec.words, minutes: rec.minutes };
  }
  return undefined;
}

function parseTocItems(raw: unknown): UnlockTocItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items: UnlockTocItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id === "string" && typeof rec.level === "number" && typeof rec.text === "string") {
      items.push({
        id: rec.id,
        level: rec.level,
        text: rec.text,
        ...(typeof rec.html === "string" ? { html: rec.html } : {}),
      });
    }
  }
  return items;
}

export async function unlockPost(
  id: string,
  password: string
): Promise<UnlockResult> {
  try {
    // 当前页面 URL 的主题挂载前缀(/themes/<name> 或空串)与真实页面路径——
    // 即使读者通过 /post/<recordId> 访问带 slug 的加密文章,cookie Path 也与
    // 浏览器地址栏一致,刷新后仍保持解锁态(CORN-17 #58)。
    const pagePath = typeof location !== "undefined" ? location.pathname : "";
    const mount = pagePath ? pagePath.match(/^\/themes\/[^/]+/) : null;
    const res = await fetch(`${__VANBLOG_THEME_PREFIX__}/api/unlock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id,
        password,
        basePath: mount ? mount[0] : "",
        ...(pagePath ? { pagePath } : {}),
      }),
    });
    const data = (await res.json().catch(() => null)) as UnlockResponse | null;
    if (res.ok) {
      return {
        ok: true,
        html: typeof data?.html === "string" ? data.html : "",
        tocItems: parseTocItems(data?.tocItems),
        readingStats: parseReadingStats(data?.readingStats),
      };
    }
    return {
      ok: false,
      message:
        (typeof data?.message === "string" && data.message) || "密码错误！请重试！",
    };
  } catch (_) {
    return { ok: false, message: "解锁失败！" };
  }
}
