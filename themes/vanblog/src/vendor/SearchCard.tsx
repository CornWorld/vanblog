/* UPSTREAM: packages/website/components/SearchCard/index.tsx@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * UPSTREAM: packages/website/components/SearchCard/a11y.ts@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * SEAM: 数据层 — searchArticles → seams/search.ts(平台 /api/vanblog/search);
 * ArticleList/KeyCard 为本目录 vendor 件。⌘K/Esc 监听、500ms 防抖、状态文案、
 * 缩放进出动画、弹窗键盘(Tab 循环 / ↑↓ 在结果间移动 / 清除按钮)全部上游原样。
 * 2026-12-09 跟进到上游 81b868f4(c15efc25 iOS Safari 点搜索聚焦输入框:经 forwardRef
 * handle 在用户手势同一轮里 reveal + focus / 13ff92b2 type=search 与 Safari 属性、清除按钮
 * 去掉 scale 动画 / 42a5ea69 弹窗键盘可达);纯逻辑在 ./searchcard/a11y.ts。
 * 另有一行 eslint 指令(renderResult 里的 no-useless-assignment),代码不动。
 * 上游 fix → 对本文件 apply patch。
 */
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { searchArticles } from "./seams/search";
import type { SearchHit } from "./seams/search";
import ArticleList from "./ArticleList";
import KeyCard from "./KeyCard";
import { shouldOpenSearchOnSlash } from "../lib/searchHighlight";
import {
  SEARCH_CLEAR_BUTTON_CLASS,
  SEARCH_CLEAR_LABEL,
  SEARCH_DIALOG_INPUT_ATTR,
  SEARCH_DIALOG_LABEL,
  SEARCH_ICON_STROKE_WIDTH,
  SEARCH_INPUT_CLASS,
  SEARCH_INPUT_LABEL,
  SEARCH_RESULT_ATTR,
  SEARCH_RESULTS_LABEL,
  describeSearchDialog,
  focusSearchDialogInput,
  handleSearchDialogKeyDown,
  handleSearchShortcutKeyDown,
  openSearchFromUserGesture,
} from "./searchcard/a11y"; // SEAM(vendor-import-paths)

export type SearchCardHandle = {
  openFromUserGesture: () => boolean;
};

const SearchCard = forwardRef<
  SearchCardHandle,
  {
    visible: boolean;
    setVisible: (v: boolean) => void;
    openArticleLinksInNewWindow: boolean;
  }
>(function SearchCard(props, ref) {
  const [result, setResult] = useState<SearchHit[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [typing, setTyping] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const visibleRef = useRef(props.visible);
  const setVisibleRef = useRef(props.setVisible);
  const reqIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  visibleRef.current = props.visible;
  setVisibleRef.current = props.setVisible;

  const closeSearch = () => {
    document.body.style.overflow = "auto";
    setVisibleRef.current(false);
  };

  const openFromUserGesture = () =>
    openSearchFromUserGesture({
      overlay: overlayRef.current,
      dialog: innerRef.current,
      input: inputRef.current,
      setVisible: (v) => setVisibleRef.current(v),
      setBodyOverflow: (overflow) => {
        document.body.style.overflow = overflow;
      },
    });

  useImperativeHandle(ref, () => ({
    openFromUserGesture,
  }));

  const openSearch = () => {
    openFromUserGesture();
  };

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const shortcut = handleSearchShortcutKeyDown({
        key: ev.key,
        ctrlKey: ev.ctrlKey,
        metaKey: ev.metaKey,
        visible: visibleRef.current,
        preventDefault: () => ev.preventDefault(),
        onOpen: openSearch,
        onClose: closeSearch,
      });
      if (shortcut) return;
      if (shouldOpenSearchOnSlash(ev, visibleRef.current)) {
        ev.preventDefault();
        openSearch();
        return;
      }
      if (!visibleRef.current || !innerRef.current) return;
      handleSearchDialogKeyDown({
        key: ev.key,
        shiftKey: ev.shiftKey,
        visible: true,
        currentTarget: innerRef.current,
        target: ev.target,
        preventDefault: () => ev.preventDefault(),
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useLayoutEffect(() => {
    if (props.visible) {
      focusSearchDialogInput({
        querySelector: (selector) =>
          innerRef.current?.querySelector(selector) ?? inputRef.current,
      });
    }
  }, [props.visible]);
  const onSearch = async (query: string) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++reqIdRef.current;
    setTyping(false);
    setLoading(true);
    try {
      const resultFromServer = await searchArticles(query, undefined, controller.signal);
      if (reqId !== reqIdRef.current) return;
      setResult(resultFromServer);
      setLoading(false);
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError" || reqId !== reqIdRef.current) {
        return;
      }
      setResult([]);
      setLoading(false);
    }
  };
  // SEAM(inline-debounce)
  // 搜索防抖:输入停 250ms 再发请求,新输入取消旧计时与在途请求(防止乱序覆盖)。
  useEffect(() => {
    if (search.trim() === "") {
      abortRef.current?.abort();
      reqIdRef.current += 1;
      setLoading(false);
      setTyping(false);
      return;
    }
    const t = setTimeout(() => {
      void onSearch(search);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  const showClear = useMemo(() => {
    return search.trim() !== "";
  }, [search]);
  const renderResult = () => {
    // eslint-disable-next-line no-useless-assignment -- 上游原样(每条分支都会重新赋值)
    let text = "";
    if (loading) {
      text = "搜索中...";
    } else {
      if (search.trim() == "") {
        text = "请输入并搜索";
      } else {
        // 有数字，有结果
        if (result.length) {
          text = "有结果";
        } else {
          // 可能是暂无结果或者输入中
          if (typing) {
            text = "输入中";
          } else {
            text = "暂无结果";
          }
        }
      }
    }
    if (text == "有结果") {
      return (
        <div>
          <ArticleList
            showYear={true}
            articles={result}
            itemAttr={SEARCH_RESULT_ATTR}
            highlightQuery={search.trim()}
            openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
            onClick={closeSearch}
          ></ArticleList>
        </div>
      );
    } else {
      return (
        <div className="mt-16 text-center">
          <div className="text-gray-600 dark:text-dark select-none">{text}</div>
        </div>
      );
    }
  };

  return (
    <div
      ref={overlayRef}
      className="fixed w-full h-full top-0 left-0 right-0 bottom-0  justify-center items-center flex"
      style={{
        zIndex: 100,
        backgroundColor: "rgba(0,0,0,0.4)",
        visibility: props.visible ? "visible" : "hidden",
      }}
      onClick={(ev) => {
        if (innerRef.current) {
          if (!innerRef.current.contains(ev.target as Node)) {
            closeSearch();
          }
        }
      }}
    >
      <div
        ref={innerRef}
        role={describeSearchDialog().role}
        aria-modal={props.visible}
        aria-label={SEARCH_DIALOG_LABEL}
        aria-hidden={!props.visible}
        className="bg-white w-3/4  p-4 rounded-xl card-shadow dark:card-shadow-dark transition-all dark:bg-dark"
        style={{
          minHeight: "280px",
          minWidth: 360,
          maxWidth: "710px",
          transform: props.visible ? "scale(100%)" : "scale(0)",
        }}
        onTransitionEnd={() => {
          if (props.visible) {
            inputRef.current?.focus();
          }
        }}
      >
        <div className="flex items-center dark:text-dark text-gray-600">
          <svg
            viewBox="0 0 1024 1024"
            version="1.1"
            xmlns="http://www.w3.org/2000/svg"
            p-id="2305"
            width="24"
            height="24"
            fill="currentColor"
            stroke="currentColor"
            strokeWidth={SEARCH_ICON_STROKE_WIDTH}
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path
              d="M789.804097 737.772047 742.865042 784.699846 898.765741 940.600545 945.704796 893.672746Z"
              p-id="2306"
            ></path>
            <path
              d="M456.92259 82.893942c-209.311143 0-379.582131 170.282245-379.582131 379.582131s170.270988 379.570875 379.582131 379.570875c209.287607 0 379.558595-170.270988 379.558595-379.570875S666.210197 82.893942 456.92259 82.893942zM770.128989 462.477097c0 172.721807-140.508127 313.229934-313.206398 313.229934-172.720783 0-313.229934-140.508127-313.229934-313.229934s140.508127-313.229934 313.229934-313.229934C629.620861 149.247162 770.128989 289.75529 770.128989 462.477097z"
              p-id="2307"
            ></path>
          </svg>
          <input
            ref={inputRef}
            value={search}
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            aria-label={SEARCH_INPUT_LABEL}
            {...{ [SEARCH_DIALOG_INPUT_ATTR]: "" }}
            onChange={(ev) => {
              setTyping(true);
              setSearch(ev.currentTarget.value);
              if (ev.currentTarget.value.trim() == "") {
                setResult([]);
              }
            }}
            placeholder={SEARCH_INPUT_LABEL}
            className={`w-full ml-2 text-base ${SEARCH_INPUT_CLASS}`}
            style={{
              height: 32,
              appearance: "none",
              border: "none",
              outline: "medium",
              backgroundColor: "inherit",
            }}
          ></input>

          <button
            type="button"
            aria-label={SEARCH_CLEAR_LABEL}
            tabIndex={showClear ? 0 : -1}
            className={SEARCH_CLEAR_BUTTON_CLASS}
            style={{
              visibility: showClear ? "visible" : "hidden",
            }}
            onClick={() => {
              setSearch("");
              setResult([]);
              inputRef.current?.focus();
            }}
          >
            <svg
              viewBox="0 0 1024 1024"
              version="1.1"
              xmlns="http://www.w3.org/2000/svg"
              fill="currentColor"
              p-id="2258"
              width="20"
              height="20"
              className="cursor-pointer"
              aria-hidden="true"
            >
              <path
                d="M512 39.384615C250.092308 39.384615 39.384615 250.092308 39.384615 512s210.707692 472.615385 472.615385 472.615385 472.615385-210.707692 472.615385-472.615385S773.907692 39.384615 512 39.384615z m96.492308 488.369231l153.6 153.6c7.876923 7.876923 7.876923 19.692308 0 27.569231l-55.138462 55.138461c-7.876923 7.876923-19.692308 7.876923-27.569231 0L525.784615 610.461538c-7.876923-7.876923-19.692308-7.876923-27.56923 0l-153.6 153.6c-7.876923 7.876923-19.692308 7.876923-27.569231 0L261.907692 708.923077c-7.876923-7.876923-7.876923-19.692308 0-27.569231l153.6-153.6c7.876923-7.876923 7.876923-19.692308 0-27.569231l-155.56923-155.56923c-7.876923-7.876923-7.876923-19.692308 0-27.569231l55.138461-55.138462c7.876923-7.876923 19.692308-7.876923 27.569231 0l155.569231 155.569231c7.876923 7.876923 19.692308 7.876923 27.56923 0l153.6-153.6c7.876923-7.876923 19.692308-7.876923 27.569231 0l55.138462 55.138462c7.876923 7.876923 7.876923 19.692308 0 27.56923l-153.6 153.6c-5.907692 7.876923-5.907692 19.692308 0 27.569231z"
                p-id="2259"
              ></path>
            </svg>
          </button>
          <KeyCard type="esc"></KeyCard>
        </div>
        <hr className="my-2 dark:border-hr-dark"></hr>
        <div
          className="dark:text-dark"
          aria-label={SEARCH_RESULTS_LABEL}
          style={{ maxHeight: 400, overflowY: "auto" }}
        >
          {renderResult()}
        </div>
        <div className="mt-3 pt-2 border-t border-[var(--border)] flex items-center justify-between text-xs text-[var(--text-muted)] select-none">
          <span>
            {search.trim() && !loading && !typing
              ? `找到 ${result.length} 篇文章`
              : "按 / 或 ⌘K 随时搜索"}
          </span>
          <span className="hidden sm:inline">↑↓ 选择 · Enter 打开 · Esc 关闭</span>
        </div>
      </div>
    </div>
  );
});

export default SearchCard;
