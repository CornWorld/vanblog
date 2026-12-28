/* UPSTREAM: packages/website/components/PostCard/index.tsx@4b488500be8100b19772ec00d8315f343a6ac21e
 * SEAM: 1) next/link → <a> + withBase;2) Markdown/bytemd(客户端渲染)→ 平台
 * remark/rehype 服务端同构产物 contentHtml/excerptHtml/encryptedHtml(消毒后
 * dangerouslySetInnerHTML,双层 .markdown-body 与上游 DOM 同构);3) hasToc/
 * TocMobile 解析 → 服务端 extractHeadings 预计算 items;4) WaLine → CommentArtalk
 * (唯一刻意评论分叉);5) 解锁流:UnLockCard setContent 收服务端消毒 HTML。
 * 其余逻辑逐字。上游 fix → 对本文件 apply patch。
 * 2026-12-09:评论配置(commentsServer / commentsSite)透传给 SubTitle 与 CommentArtalk——文章页此前漏传
 * commentsServer(018ee6c2 改解锁流时删掉了),评论组件一直拿到空地址、不渲染,计数恒为 0。
 */
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import AlertCard from "./AlertCard";
import ArticleCover from "./ArticleCover";
import CopyRight from "./CopyRight";
import Reward from "./Reward";
import TopPinIcon from "./TopPinIcon";
import UnLockCard from "./UnLockCard";
import CommentArtalk from "./CommentArtalk";
import { PostBottom } from "./PostCardBottom";
import { SubTitle, Title } from "./PostCardTitle";
import MarkdownTocBar from "./MarkdownTocBar";
import type { NavItem } from "./MarkdownTocBar";
import TocDrawer from "./TocDrawer";
import type { ReadingStats } from "../lib/readingTime";
import { withBase } from "../lib/base";

const getTarget = (newTab: boolean) => (newTab ? "_blank" : "_self");

// SEAM: 上游 TocMobile/index.tsx 包装层逐字(内部 MarkdownTocBar 为平台 items 版)
function TocMobile(props: { items: Omit<NavItem, "index">[] }) {
  return (
    <div className="block lg:hidden toc-mobile">
      <MarkdownTocBar
        items={props.items}
        headingOffset={56}
        mobile={true}
      />
    </div>
  );
}

export default function (props: {
  id: number | string;
  /** SEAM: PocketBase record ID(用于编辑链接 /admin/edit/<editId>;id 可能是 slug) */
  editId?: string;
  title: string;
  updatedAt: Date;
  createdAt: Date;
  catelog: string;
  setContent?: (content: string) => void;
  type: "overview" | "article" | "about";
  pay?: string[];
  payDark?: string[];
  author?: string;
  tags?: string[];
  next?: { id: number | string; title: string; pathname?: string };
  pre?: { id: number | string; title: string; pathname?: string };
  enableComment: "true" | "false";
  top: number;
  private: boolean;
  showDonateInAbout?: boolean;
  hideDonate?: boolean;
  hideCopyRight?: boolean;
  openArticleLinksInNewWindow: boolean;
  copyrightAggreement: string;
  customCopyRight: string | null;
  showExpirationReminder: boolean;
  showEditButton: boolean;
  /** 文章题头图 URL(上游 #595 / 3a94e2a0,来自 posts.meta cover/image/ogImage) */
  cover?: string | null;
  /** SEAM: 服务端渲染管线产物 — type=article 全文 / overview 摘要 / 加密卡提示,
   * 已消毒 HTML(对应上游 raw content + 客户端 Markdown/bytemd 渲染)。
   * 文章页正文改走 children slot(见渲染处注释),本 prop 保留为 overview /
   * 加密提示 / 无 slot 调用方的回退。 */
  contentHtml?: string;
  /** SEAM: Astro 默认 slot 注入的正文 HTML(文章页;不进 island props 序列化) */
  children?: ReactNode;
  /** SEAM: overview 加密卡提示 HTML(上游由 calContent 内联字符串渲染) */
  encryptedHtml?: string;
  /** SEAM: overview 摘要 HTML(上游按 <!-- more --> 客户端切分) */
  excerptHtml?: string;
  /** SEAM: hasToc(content) 服务端预计算 + 标题锚点提取(extractHeadings) */
  showToc?: boolean;
  tocItems?: Omit<NavItem, "index">[];
  /** SEAM: Artalk 服务地址(上游 WaLine 自取站点配置) */
  commentsServer?: string;
  /** SEAM: Artalk 站点名(site.commentsConfig.site,默认 VanBlog) */
  commentsSite?: string;
  /** SEAM: 服务端注入当前浏览计数(上游 PostViewer 客户端自取) */
  views?: number;
  /** 主题设置 showViews: false 时隐藏浏览量 */
  showViews?: boolean;
  /** 主题设置 showReadingTime: false 时隐藏字数与预计阅读时间 */
  showReadingTime?: boolean;
  /** 服务端计算的文章字数与阅读时间(锁态为 null,解锁后补填) */
  readingStats?: ReadingStats | null;
}) {
  const [lock, setLock] = useState(props.type != "overview" && props.private);
  const [unlockedHtml, setUnlockedHtml] = useState<string | null>(null);
  const [unlockedTocItems, setUnlockedTocItems] = useState<Omit<NavItem, "index">[] | null>(null);
  const [unlockedReadingStats, setUnlockedReadingStats] = useState<ReadingStats | null>(null);
  // SEAM: Astro island 无法序列化函数 prop,客户端水合后 props.setContent 为 undefined;
  // 解锁接口已返回服务端渲染好的 HTML 并下发 path 限定解锁 cookie,直接原位渲染正文
  // (保留「解锁成功！」toast、无整页闪烁;刷新后仍由 cookie 驱动 SSR 渲染全文)。
  const handleSetContent =
    props.setContent ??
    ((html: string) => {
      setUnlockedHtml(html);
    });
  useEffect(() => {
    if (unlockedHtml !== null && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("vanblog:post-unlocked"));
    }
  }, [unlockedHtml]);
  const showDonate = useMemo(() => {
    if (lock) {
      return false;
    }
    if (props.hideDonate) {
      return false;
    }
    if (!props.pay || props.pay.length <= 0) {
      return false;
    }
    if (props.type == "article") {
      return true;
    }
    if (props.type == "about" && props.showDonateInAbout) {
      return true;
    }
    return false;
  }, [props, lock]);

  // SEAM: 摘要/加密提示切分已在服务端完成(remark/rehype 同构渲染),直接取
  // 渲染产物;lock 解锁后 setContent 下发的也是服务端消毒 HTML。
  const calContent = lock
    ? (props.contentHtml ?? "")
    : props.type == "overview"
      ? (props.private ? props.encryptedHtml ?? props.contentHtml ?? "" : props.excerptHtml ?? props.contentHtml ?? "")
      : (props.contentHtml ?? "");

  const effectiveTocItems = unlockedTocItems ?? props.tocItems ?? [];
  const showToc = !lock && props.type == "article" && (Boolean(props.showToc) || effectiveTocItems.length > 0);
  const effectiveReadingStats =
    !lock && props.showReadingTime !== false
      ? (unlockedReadingStats ?? props.readingStats ?? null)
      : null;

  return (
    <div className="post-card-wrapper">
      <div
        style={{ position: "relative" }}
        id="post-card"
        className="overflow-hidden post-card bg-white card-shadow py-4 px-1 sm:px-3 md:py-6 md:px-5 dark:bg-dark  dark:nav-shadow-dark"
      >
        {props.type == "article" && !lock && (
          <ArticleCover src={props.cover} alt={props.title} />
        )}
        {props.top != 0 && <TopPinIcon></TopPinIcon>}
        <Title
          type={props.type}
          id={props.id}
          editId={props.editId}
          title={props.title}
          openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
          showEditButton={props.showEditButton}
        />

        <SubTitle
          views={props.views}
          showViews={props.showViews}
          locked={lock}
          readingStats={effectiveReadingStats}
          openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
          type={props.type}
          id={props.id}
          updatedAt={props.updatedAt}
          createdAt={props.createdAt}
          catelog={props.catelog}
          enableComment={props.enableComment}
          commentsConfigured={!!props.commentsServer}
        />
        <div className="text-sm md:text-base  text-gray-600 mt-4 mx-2">
          {props.type == "article" && (
            <AlertCard
              showExpirationReminder={props.showExpirationReminder}
              updatedAt={props.updatedAt}
              createdAt={props.createdAt}
            ></AlertCard>
          )}
          {lock ? (
            <UnLockCard
              setLock={setLock}
              setContent={handleSetContent}
              onUnlock={({ tocItems, readingStats }) => {
                if (tocItems && tocItems.length > 0) {
                  setUnlockedTocItems(tocItems);
                }
                if (readingStats && readingStats.words > 0) {
                  setUnlockedReadingStats(readingStats);
                }
              }}
              id={props.id}
            />
          ) : (
            <>
              {showToc && effectiveTocItems.length > 0 && <TocMobile items={effectiveTocItems} />}
              {showToc && effectiveTocItems.length > 0 && <TocDrawer items={effectiveTocItems} />}
              <div className="markdown-body">
                <div className="markdown-body">
                  {/* 正文优先走 Astro 命名 slot(文章页注入):全文 HTML 不进
                      astro-island props 序列化(整篇会出现两份,页面体积翻倍);
                      原位解锁后由 unlockedHtml 接管;overview/加密卡走 contentHtml prop。 */}
                  {unlockedHtml !== null ? (
                    <div dangerouslySetInnerHTML={{ __html: unlockedHtml }} />
                  ) : (
                    props.children ?? (
                      <div dangerouslySetInnerHTML={{ __html: calContent }} />
                    )
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {props.type == "overview" && (
          <div className="w-full flex justify-center mt-4 ">
            <a
              href={withBase(`/post/${props.id}`)}
              target={getTarget(props.openArticleLinksInNewWindow)}
            >
              <div className=" dark:bg-dark dark:hover:bg-dark-light dark:hover:text-dark-r dark:border-dark dark:text-dark hover:bg-gray-800 hover:text-gray-50 border-2 border-gray-800 text-sm md:text-base text-gray-700 px-2 py-1 transition-all rounded">
                阅读全文
              </div>
            </a>
          </div>
        )}
        {showDonate && props.pay && (
          <Reward
            aliPay={(props?.pay as any)[0]}
            weChatPay={(props?.pay as any)[1]}
            aliPayDark={(props?.payDark || ["", ""])[0]}
            weChatPayDark={(props?.payDark || ["", ""])[1]}
            author={props.author as any}
            id={props.id}
          ></Reward>
        )}
        {props.type == "article" && !lock && !props?.hideCopyRight && (
          <CopyRight
            customCopyRight={props.customCopyRight}
            author={props.author as any}
            id={props.id}
            showDonate={showDonate}
            copyrightAggreement={props.copyrightAggreement}
          ></CopyRight>
        )}

        <PostBottom
          type={props.type}
          lock={lock}
          tags={props.tags}
          next={props.next}
          pre={props.pre}
          openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
        />
        <div
          style={{
            height: props.type == "about" && !showDonate ? "16px" : "0",
          }}
        ></div>
      </div>
      {/* SEAM: WaLine → CommentArtalk(唯一刻意评论分叉);文章级 pay 打赏
          登记延后(pay 字段平台 posts 表未落,见决策文档对照表) */}
      {props.type != "overview" && (
        <CommentArtalk
          server={props.commentsServer || ""}
          site={props.commentsSite}
          path={props.type == "about" ? "/about" : "/post/" + props.id}
        />
      )}
    </div>
  );
}
