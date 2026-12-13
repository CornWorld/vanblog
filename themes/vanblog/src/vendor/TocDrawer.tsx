/* UPSTREAM: packages/website/components/TocDrawer/index.tsx@2b08bd42f423f1a9eac908a8183436487482be9a
 * SEAM: 1) content → items(服务端 extractHeadings / 原位解锁返回);
 * 2) 打开抽屉时锁定 body 滚动,关闭/卸载时恢复原值;Escape/关闭按钮将焦点退回悬浮钮。
 * 上游 fix → 对本文件 apply patch。
 */
import { useEffect, useRef, useState } from "react";
import MarkdownTocBar from "./MarkdownTocBar";
import type { TocDrawerInputItem } from "./tocDrawerModel";
import {
  reduceTocDrawerOpen,
  shouldShowMobileTocFab,
  TOC_DRAWER_CLOSE_LABEL,
  TOC_DRAWER_FAB_CLASS,
  TOC_DRAWER_OPEN_LABEL,
  TOC_DRAWER_PANEL_CLASS,
  TOC_DRAWER_PANEL_ID,
  TOC_DRAWER_ROOT_CLASS,
  TOC_DRAWER_TITLE,
} from "./tocDrawerModel";

export default function TocDrawer(props: {
  items: TocDrawerInputItem[];
  headingOffset?: number;
}) {
  const [open, setOpen] = useState(false);
  const fabRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen((current) => reduceTocDrawerOpen(current, "escape"));
        fabRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!shouldShowMobileTocFab(props.items)) {
    return null;
  }

  return (
    <div className={`${TOC_DRAWER_ROOT_CLASS} lg:hidden`}>
      <button
        ref={fabRef}
        type="button"
        data-toc-fab
        className={`${TOC_DRAWER_FAB_CLASS} dark:nav-shadow-dark text-gray-600 rounded-xl transform transition-all dark:bg-dark hover:scale-110 fill-dark dark:text-dark`}
        aria-label={TOC_DRAWER_OPEN_LABEL}
        aria-expanded={open}
        aria-controls={TOC_DRAWER_PANEL_ID}
        title={TOC_DRAWER_OPEN_LABEL}
        onClick={() => setOpen((current) => reduceTocDrawerOpen(current, "open"))}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          width="24"
          height="24"
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M4 6h16v2H4V6zm0 5h16v2H4v-2zm0 5h10v2H4v-2z" />
        </svg>
      </button>
      {open ? (
        <>
          <div
            data-toc-drawer-overlay
            className="toc-drawer-overlay"
            onClick={() =>
              setOpen((current) => reduceTocDrawerOpen(current, "overlay"))
            }
          />
          <aside
            id={TOC_DRAWER_PANEL_ID}
            data-toc-drawer
            className={`${TOC_DRAWER_PANEL_CLASS} toc-mobile bg-white dark:bg-dark dark:nav-shadow-dark`}
            role="dialog"
            aria-modal="true"
            aria-label={TOC_DRAWER_TITLE}
          >
            <button
              type="button"
              className="toc-drawer-close text-gray-600 dark:text-dark"
              aria-label={TOC_DRAWER_CLOSE_LABEL}
              title={TOC_DRAWER_CLOSE_LABEL}
              onClick={() => {
                setOpen((current) => reduceTocDrawerOpen(current, "close"));
                fabRef.current?.focus();
              }}
            >
              ×
            </button>
            <MarkdownTocBar
              items={props.items}
              headingOffset={props.headingOffset ?? 56}
              mobile
              onNavigate={() =>
                setOpen((current) => reduceTocDrawerOpen(current, "select"))
              }
            />
          </aside>
        </>
      ) : null}
    </div>
  );
}
