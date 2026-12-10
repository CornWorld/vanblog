/* UPSTREAM: packages/website/components/MarkdownTocBar/index.tsx@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * UPSTREAM: packages/website/components/MarkdownTocBar/core.tsx@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * UPSTREAM: packages/website/components/MarkdownTocBar/tools.ts@4b488500be8100b19772ec00d8315f343a6ac21e
 * UPSTREAM: packages/website/components/Toc/index.tsx@4b488500be8100b19772ec00d8315f343a6ac21e
 * SEAM: 数据层 props 化 — 上游 index.tsx 在客户端 parseNavStructure(content) 洗刷原始
 * markdown 再解析标题;平台 remark/rehype 管线已在服务端产出唯一 id 锚点,由
 * src/lib/toc.ts extractHeadings(html) 提取后经 items props 注入。
 * getEl 由 `h{level}[data-id=text]` 多重匹配改为 getElementById(平台锚点唯一、可靠)。
 * 2026-12-09 跟进到上游 81b868f4:
 *  - c6959ea6 目录项是真 <a>(键盘可达、href 可复制,空格键也跳;进入页面带 #hash 时对位);
 *  - 30dd8a58 跳转前先让上方的 lazy 图片加载、版面稳定后再对位(./markdowntoc/scrollToHeading.ts);
 *  - 09fd3faa 带公式的标题在目录里渲染 KaTeX。上游是客户端把标题里的 $…$ 再渲染一遍
 *    (tocMath.ts);平台标题在服务端已是 KaTeX HTML,lib/toc.ts 直接取可见那份经 items.html 传入。
 * 平台形态差异:锚点是服务端产出的唯一 id(上游拿标题原文当 id),所以 href / hash / data-id 用 item.id;
 * 标题位置按文档算(headingDocTop)——文章卡片 .post-card 是 position: relative,上游的 el.offsetTop
 * 在这里只到卡片顶,跳转会少算卡片自身的偏移(2026-12-09 实测少 72px;此前一直如此)。
 * 滚动监听(throttle 100ms)/hash replaceState/800ms 平滑滚动/TOC 容器滚动条联动/
 * headroom 收放 — 上游原样。上游 fix → 对本文件 apply patch。
 */
import { useEffect, useRef, useState } from "react";
import throttle from "lodash/throttle";
import Headroom from "headroom.js";
import { scrollTo } from "./scroll";
import { headingDocTop, scrollElUntilSettled, scrollToNavHeading } from "./markdowntoc/scrollToHeading";

/** 与 src/lib/toc.ts TocItem 结构兼容;index 为文档顺序号(上游 NavItem.index 语义)。 */
export interface NavItem {
  id: string;
  level: number; // 1-6(h1-h6)
  text: string;
  /** 富文本标签(KaTeX 等);缺省时渲染 text。 */
  html?: string;
  index: number;
}

// 上游 tools.ts getEl:按 tag+data-id 文本匹配、重名按序号消歧。
// 平台锚点 id 全局唯一,直接 getElementById。
const getEl = (item: NavItem): HTMLElement | null =>
  typeof document !== "undefined" ? document.getElementById(item.id) : null;

/** `#` + encodeURIComponent(id),与标题永久链接的 href 同形(平台管线 rehype-enhance.ts)。 */
const headingHref = (id: string) => `#${encodeURIComponent(id)}`;

function decodeHash(rawHash: string): string {
  try {
    return decodeURIComponent(rawHash);
  } catch {
    return rawHash;
  }
}

function Core(props: {
  items: NavItem[];
  headingOffset: number;
  mobile?: boolean;
  onNavigate?: (item: NavItem) => void;
}) {
  const { items } = props;
  const [currIndex, setCurrIndex] = useState(-1);

  const updateHash = (id: string) => {
    if (!id || typeof window === "undefined") return;
    const next = headingHref(id);
    // 浏览器交回的 hash 可能已解码或编过码,解码后比,免得每次滚动都写一遍历史。
    if (decodeHash(window.location.hash.replace(/^#/, "")) === id) {
      return;
    }
    window.history.replaceState(null, "", next);
  };
  const handleScroll = throttle((ev: Event) => {
    ev.stopPropagation();
    ev.preventDefault();

    let top: NavItem | null = null;
    let lastMin = 9999999999;
    for (const each of items) {
      const el = getEl(each);
      if (!top) {
        top = each;
      }
      if (el) {
        const scrollTop =
          window.pageYOffset ||
          document.documentElement.scrollTop ||
          document.body.scrollTop ||
          0;
        // SEAM(document-relative-heading-top):文章卡片是定位祖先,offsetTop 只到卡片顶
        const v = Math.abs(scrollTop + props.headingOffset - headingDocTop(el));
        if (v <= lastMin) {
          lastMin = v;
          top = each;
        }
      }
    }
    if (top) {
      setCurrIndex(top.index);
      updateHash(top.id);
    }
  }, 100);

  useEffect(() => {
    updateTocScrollbar();
  }, [currIndex, props.headingOffset]);

  const updateTocScrollbar = () => {
    const el = document.querySelector(
      "#toc-container > div > div.markdown-navigation > .title-anchor.active"
    ) as HTMLElement;

    const container = document.querySelector("#toc-container");
    if (el && container) {
      let to = el.offsetTop ?? 0;
      if (to <= props.headingOffset) {
        to = 0;
      } else {
        to = to - 100;
      }
      scrollTo(container, {
        top: to,
        behavior: "smooth",
      });
    }
  };

  useEffect(() => {
    window.addEventListener("scroll", handleScroll);
    return () => {
      window.removeEventListener("scroll", handleScroll);
    };
  }, []);

  // 带着锚点进页面、或点标题永久链接 / 手改 hash:平滑滚到对应标题并等版面稳定。
  useEffect(() => {
    const jumpHash = () => {
      const raw = window.location.hash.replace(/^#/, "");
      if (!raw) return;
      const id = decodeHash(raw);
      const item = items.find((each) => each.id === id);
      if (item) {
        void scrollToNavHeading(item, items, props.headingOffset);
        return;
      }
      const el = document.getElementById(id);
      if (el) {
        void scrollElUntilSettled(el, props.headingOffset);
      }
    };
    jumpHash();
    window.addEventListener("hashchange", jumpHash);
    return () => {
      window.removeEventListener("hashchange", jumpHash);
    };
  }, [items, props.headingOffset]);

  const jumpToItem = (each: NavItem) => {
    updateHash(each.id);
    void scrollToNavHeading(each, items, props.headingOffset);
    props.onNavigate?.(each);
  };

  const res = [];
  for (const each of items) {
    const cls = `title-anchor title-level${each.level} ${
      currIndex == each.index ? "active" : ""
    }`;
    res.push(
      <a
        key={each.index}
        className={cls}
        data-id={each.id}
        href={headingHref(each.id)}
        aria-current={currIndex == each.index ? "true" : undefined}
        onClick={(e) => {
          e.preventDefault();
          jumpToItem(each);
        }}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Spacebar") {
            e.preventDefault();
            jumpToItem(each);
          }
        }}
      >
        {each.html != null ? (
          <span dangerouslySetInnerHTML={{ __html: each.html }} />
        ) : (
          each.text
        )}
      </a>
    );
  }

  return (
    <>
      <div className="relative" style={{ position: "relative" }}>
        {props.mobile ? (
          <>
            <h2
              style={{ fontWeight: 600, fontSize: "1.5em", marginBottom: 4 }}
              className="text-gray-700 dark:text-dark "
            >
              目录
            </h2>
          </>
        ) : (
          <div
            className="text-center text-lg font-medium mt-4 text-gray-700 dark:text-dark cursor-pointer"
            onClick={() => {
              scrollTo(window, {
                top: 0,
                easing: "ease-in-out",
                duration: 800,
              });
            }}
          >
            目录
          </div>
        )}

        <div className="markdown-navigation" style={{ position: "relative" }}>
          {res}
        </div>
        <div style={{ marginBottom: 10, marginTop: -2 }} />
      </div>
    </>
  );
}

/** 上游 index.tsx:原为 content 解析包装;此处仅做 index 归一(props 已是解析产物)。 */
export default function MarkdownTocBar(props: {
  items: Omit<NavItem, "index">[];
  headingOffset?: number;
  mobile?: boolean;
  onNavigate?: (item: NavItem) => void;
}) {
  const items = props.items.map((it, i) => ({ ...it, index: i }));
  return (
    <Core
      items={items}
      mobile={props.mobile}
      onNavigate={props.onNavigate}
      headingOffset={props.headingOffset || 0}
    />
  );
}

/** 上游 Toc/index.tsx 原样(仅 content→items):sticky 卡片 + headroom 收放。 */
export function TocCard(props: { items: Omit<NavItem, "index">[]; showSubMenu: "true" | "false" }) {
  const { current } = useRef<{ hasInit: boolean }>({ hasInit: false });
  useEffect(() => {
    if (!current.hasInit) {
      current.hasInit = true;
      const el = document.querySelector("#toc-card");
      if (el) {
        const headroom = new Headroom(el as HTMLElement, {
          classes: {
            initial: `side-bar${props.showSubMenu == "true" ? "" : " no-submenu"}`,
            pinned: "side-bar-pinned",
            unpinned: "side-bar-unpinned",
            top: "side-bar-top",
            notTop: "side-bar-not-top",
          },
        });
        headroom.init();
      }
    }
  }, [current]);
  return (
    <div className="sticky" id="toc-card">
      <div
        id="toc-container"
        className="bg-white w-60 card-shadow dark:card-shadow-dark ml-2 dark:bg-dark overflow-y-auto pb-2"
        style={{ maxHeight: "calc(100vh - 200px)" }}
      >
        <MarkdownTocBar items={props.items} headingOffset={56} />
      </div>
    </div>
  );
}
