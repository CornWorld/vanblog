/* UPSTREAM: packages/website/components/TocDrawer/model.ts@2b08bd42f423f1a9eac908a8183436487482be9a
 * SEAM: 平台标题由服务端 extractHeadings 预提取为 items(Omit<NavItem,"index">[]),
 * 不在客户端重复 parseNavStructure(content);状态机、无障碍标签与类名契约逐字对齐上游。
 * 上游 fix → 对本文件 apply patch。
 */
import type { NavItem } from "./MarkdownTocBar";

export type TocDrawerInputItem = Omit<NavItem, "index">;

export const TOC_DRAWER_OPEN_LABEL = "打开目录";
export const TOC_DRAWER_CLOSE_LABEL = "关闭目录";
export const TOC_DRAWER_TITLE = "目录";
export const TOC_DRAWER_PANEL_ID = "toc-drawer-panel";
export const TOC_DRAWER_FAB_ATTR = "data-toc-fab";
export const TOC_DRAWER_PANEL_ATTR = "data-toc-drawer";
export const TOC_DRAWER_OVERLAY_ATTR = "data-toc-drawer-overlay";
export const TOC_DRAWER_ROOT_CLASS = "toc-drawer-root";
export const TOC_DRAWER_FAB_CLASS = "toc-drawer-fab";
export const TOC_DRAWER_PANEL_CLASS = "toc-drawer-panel";
export const TOC_DRAWER_DESKTOP_MIN_WIDTH = 1024;

export type TocDrawerAction =
  | "open"
  | "close"
  | "toggle"
  | "select"
  | "overlay"
  | "escape";

export function shouldShowMobileTocFab(
  items: ReadonlyArray<TocDrawerInputItem> | null | undefined
): boolean {
  return Array.isArray(items) && items.length > 0;
}

export function tocDrawerEntries(
  items: ReadonlyArray<TocDrawerInputItem> | null | undefined
) {
  if (!Array.isArray(items)) return [];
  return items.map((item, index) => ({
    id: item.id,
    text: item.text,
    level: item.level,
    index,
  }));
}

export function reduceTocDrawerOpen(
  open: boolean,
  action: TocDrawerAction
): boolean {
  switch (action) {
    case "open":
      return true;
    case "toggle":
      return !open;
    case "close":
    case "select":
    case "overlay":
    case "escape":
      return false;
    default:
      return open;
  }
}

export function describeTocDrawer(
  items: ReadonlyArray<TocDrawerInputItem> | null | undefined,
  open: boolean
) {
  const entries = tocDrawerEntries(items);
  const showFab = entries.length > 0;
  return {
    showFab,
    open: showFab && open,
    entries,
    fab: {
      tag: "button" as const,
      type: "button" as const,
      ariaLabel: TOC_DRAWER_OPEN_LABEL,
      attr: TOC_DRAWER_FAB_ATTR,
      className: TOC_DRAWER_FAB_CLASS,
    },
    panel: {
      id: TOC_DRAWER_PANEL_ID,
      role: "dialog" as const,
      ariaModal: true,
      ariaLabel: TOC_DRAWER_TITLE,
      attr: TOC_DRAWER_PANEL_ATTR,
      className: TOC_DRAWER_PANEL_CLASS,
    },
  };
}
