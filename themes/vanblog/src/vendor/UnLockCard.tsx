/* UPSTREAM: packages/website/components/UnLockCard/index.tsx@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * UPSTREAM: packages/website/components/UnLockCard/copy.ts@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * UPSTREAM: packages/website/components/Loading/index.tsx@4b488500be8100b19772ec00d8315f343a6ac21e
 * SEAM: 数据层 — 上游 getArticleByIdOrPathnameWithPassword(SWR/fetch 整篇内容)
 * → seams/unlock.ts unlockPost(POST /api/unlock,服务端渲染消毒后返回 html)。
 * toast 反馈/加载态/输入交互原样。上游 fix → 对本文件 apply patch。
 * 2026-12-09 跟进上游 81b868f4(20912592:提示文案「文章已解锁」改「文章已加密」,它说的是还没解锁的状态)。
 */
import { useState } from "react";
import toast from "react-hot-toast";
import { unlockPost } from "./seams/unlock";
import type { UnlockTocItem } from "./seams/unlock";
import type { ReadingStats } from "../lib/readingTime";

/** 上游 Loading/index.tsx 原样(children 类型按项目规则收窄)。 */
function Loading(props: { children: React.ReactNode; loading: boolean }) {
  if (props.loading) {
    return <div className="loader"></div>;
  }
  return props?.children;
}

export default function UnLockCard(props: {
  id: number | string;
  setLock: (l: boolean) => void;
  setContent: (s: string) => void;
  onUnlock?: (result: {
    html: string;
    tocItems?: UnlockTocItem[];
    readingStats?: ReadingStats;
  }) => void;
}) {
  const [value, setValue] = useState("");
  const [loading, setLoading] = useState(false);

  const onSuccess = (message: string) => {
    toast.success(message, {
      className: "toast",
    });
  };
  const onError = (message: string) => {
    toast.error(message, {
      className: "toast",
    });
  };
  const fetchArticle = async () => {
    try {
      const res = await unlockPost(String(props.id), value);
      if (!res.ok) {
        onError(res.message);
        return false;
      }
      return res;
    } catch (_) {
      onError("密码错误！请重试！");
      return false;
    }
  };
  const handleClick = async () => {
    if (loading) return;
    if (value == "") {
      onError("输入不能为空！");
      return;
    }
    setLoading(true);
    try {
      const article = await fetchArticle();
      if (article) {
        setLoading(false);
        onSuccess("解锁成功！");
        props.onUnlock?.({
          html: article.html,
          tocItems: article.tocItems,
          readingStats: article.readingStats,
        });
        props.setContent(article.html);
        props.setLock(false);
      } else {
        setLoading(false);
      }
    } catch (_) {
      onError("解锁失败！");
      setLoading(false);
    }
  };
  return (
    <>
      <Loading loading={loading}>
        <div className="mb-2">
          <p className="mb-2 text-gray-600 dark:text-dark ">
            文章已加密，请输入密码后查看：
          </p>
          <form
            className="flex items-center"
            onSubmit={(ev) => {
              ev.preventDefault();
              void handleClick();
            }}
          >
            <div className=" bg-gray-100 rounded-md dark:bg-dark-2 overflow-hidden grow">
              <input
                type="password"
                value={value}
                aria-label="文章访问密码"
                autoComplete="current-password"
                disabled={loading}
                onChange={(ev) => {
                  setValue(ev.currentTarget.value);
                }}
                placeholder={"请输入密码"}
                className="ml-2 w-full text-base dark:text-dark "
                style={{
                  height: 32,
                  appearance: "none",
                  border: "none",
                  outline: "medium",
                  backgroundColor: "inherit",
                }}
              ></input>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="grow-0 text-gray-500 dark:text-dark ml-2 rounded-md dark:bg-dark-2 bg-gray-200 transition-all hover:text-lg w-20 h-8"
            >
              确认
            </button>
          </form>
        </div>
      </Loading>
    </>
  );
}
