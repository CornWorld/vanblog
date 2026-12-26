/* UPSTREAM: packages/website/utils/useStickySidebar.ts@bd28bd9865bd2b55505e9e04332ef9a09b252a6c
 * SEAM: 无 — 逐字搬运。修复 AuthorCard 原无依赖 useEffect 重复绑监听与
 * TocCard 卸载未 destroy 的泄漏,并给 destroy 补 try/catch 防节点已摘除报错。
 * 上游 fix → 对本文件 apply patch。
 */
import { useEffect } from "react";
import Headroom from "headroom.js";

export function useStickySidebar(id: string, showSubMenu: "true" | "false") {
  useEffect(() => {
    const el = document.getElementById(id);
    if (!el) return;
    const addNoSubmenu = showSubMenu !== "true";
    if (addNoSubmenu) {
      el.classList.add("no-submenu");
    } else {
      el.classList.remove("no-submenu");
    }
    const headroom = new Headroom(el, {
      classes: {
        initial: "side-bar",
        pinned: "side-bar-pinned",
        unpinned: "side-bar-unpinned",
        top: "side-bar-top",
        notTop: "side-bar-not-top",
      },
    });
    headroom.init();
    return () => {
      try {
        headroom.destroy();
      } catch {
        // Ignore Headroom destroy errors if init aborted or element detached
      }
      if (addNoSubmenu) {
        el.classList.remove("no-submenu");
      }
    };
  }, [id, showSubMenu]);
}
