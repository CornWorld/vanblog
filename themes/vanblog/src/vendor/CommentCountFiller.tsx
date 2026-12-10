/* UPSTREAM: (平台文件,无上游对应)
 * SEAM: 平台自有(上游无对应)。列表页文章卡上的评论数:上游首页是写死的 0(评论组件不挂首页)。
 * 浏览器空闲后按 Artalk stats 实填;文章卡是后水合的 island,所以盯着 DOM 里新出现的计数节点。
 * 文章页的计数由 CommentArtalk 自己填(同一个 fillCommentCounts,节点不会查两次)。
 * 取数与写入在 ./commentCount。
 */
import { useEffect } from "react";
import { fillCommentCounts } from "./commentCount";

export default function CommentCountFiller(props: { server: string; site?: string }) {
  useEffect(() => {
    if (!props.server || typeof document === "undefined") return;
    const fill = () => fillCommentCounts(props.server, props.site || "VanBlog");
    fill();
    const observer = new MutationObserver(() => fill());
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [props.server, props.site]);
  return null;
}
