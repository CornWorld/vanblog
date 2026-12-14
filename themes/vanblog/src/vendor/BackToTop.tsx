/* UPSTREAM: packages/website/components/BackToTop/index.tsx@4b488500be8100b19772ec00d8315f343a6ac21e
 * UPSTREAM: packages/website/styles/back-to-top.module.css@4b488500be8100b19772ec00d8315f343a6ac21e
 * SEAM: utils/scroll 复用本目录 vendor/scroll.ts;getScrollTop/scrollToTop 内联
 * (单调用点)。上游 fix → 对本文件 apply patch。
 * 偏离(2026-10-04):监听从「document 捕获 + stopPropagation/preventDefault」
 * 改为 window 普通 scroll 监听、dep []。原写法在捕获阶段吞掉事件,headroom
 * (window 冒泡监听)收不到 scroll,导航栏上滑不再弹出;preventDefault 对
 * scroll 事件无效。每 500ms 也足够显示/隐藏按钮。
 */
import { useEffect, useState } from "react";
import { scrollTo } from "./scroll";
import style from "./back-to-top.module.css";

const RING_RADIUS = 18;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export default function BackToTop() {
  const [display, setDisplay] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let rafId = 0;
    const sync = () => {
      rafId = 0;
      const y = window.scrollY || window.pageYOffset || 0;
      setDisplay(y > 300);
      const max = Math.max(
        document.documentElement.scrollHeight - window.innerHeight,
        1
      );
      setProgress(Math.min(1, Math.max(0, y / max)));
    };
    const onScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(sync);
      }
    };

    sync();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const dashOffset = RING_CIRCUMFERENCE * (1 - progress);

  return (
    <>
      {display && (
        <button
          type="button"
          title="返回顶部"
          aria-label="返回顶部"
          className={`${style.backToTop} dark:nav-shadow-dark text-gray-600 rounded-xl transform transition-all dark:bg-dark hover:scale-110 fill-dark dark:text-dark focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-2`}
          onClick={() =>
            scrollTo(window, {
              top: 0,
              easing: "ease-in-out",
              duration: 800,
            })
          }
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 42 42"
            width="42"
            height="42"
            className="absolute inset-0 pointer-events-none"
            style={{ transform: "rotate(-90deg)" }}
          >
            <circle
              cx="21"
              cy="21"
              r={RING_RADIUS}
              fill="none"
              stroke="var(--border)"
              strokeWidth="2"
              opacity="0.55"
            />
            <circle
              cx="21"
              cy="21"
              r={RING_RADIUS}
              fill="none"
              stroke="var(--accent)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 1024 1024"
            width="20"
            height="20"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M512 843.2c-36.2 0-66.4-13.6-85.8-21.8-10.8-4.6-22.6 3.6-21.8 15.2l7 102c.4 6.2 7.6 9.4 12.6 5.6l29-22c3.6-2.8 9-1.8 11.4 2l41 64.2c3 4.8 10.2 4.8 13.2 0l41-64.2c2.4-3.8 7.8-4.8 11.4-2l29 22c5 3.8 12.2.6 12.6-5.6l7-102c.8-11.6-11-20-21.8-15.2-19.6 8.2-49.6 21.8-85.8 21.8z" />
            <path d="m795.4 586.2-96-98.2C699.4 172 513 32 513 32S324.8 172 324.8 488l-96 98.2c-3.6 3.6-5.2 9-4.4 14.2L261.2 824c1.8 11.4 14.2 17 23.6 10.8L419 744s41.4 40 94.2 40c52.8 0 92.2-40 92.2-40l134.2 90.8c9.2 6.2 21.6.6 23.6-10.8l37-223.8c.4-5.2-1.2-10.4-4.8-14zM513 384c-34 0-61.4-28.6-61.4-64s27.6-64 61.4-64c34 0 61.4 28.6 61.4 64S547 384 513 384z" />
          </svg>
        </button>
      )}
    </>
  );
}
