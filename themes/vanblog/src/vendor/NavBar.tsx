/* UPSTREAM: packages/website/components/NavBar/index.tsx@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * UPSTREAM: packages/website/api/getAllData.ts@4b488500be8100b19772ec00d8315f343a6ac21e
 * UPSTREAM: packages/website/utils/encode.ts@4b488500be8100b19772ec00d8315f343a6ac21e
 * SEAM: 1) next/link → <a> + withBase;2) ThemeContext → seams/theme.ts useRealTheme(logo 明暗
 * 切换语义不变);3) utils/encode encodeQuerystring 内联;4) categories prop 改
 * {id,name}[] 并按上游形态 /category/{name} 链接;
 * 5) palettePicker 插位:平台调色盘 UI(上游无),渲染在 ThemeButton 之后;
 * 6) next/router useRouter().asPath → currentPath prop(页面经 Astro 注入 Astro.url.pathname,
 *    MPA 无客户端路由,SSR 即出当前项 aria-current);7) 纯类型导入加 type。
 * 2026-12-09 跟进到上游 81b868f4(39644137 导航当前项 / 72a9ff27 移动端站点名整行居中 /
 * 0a467331 header 图标按钮键盘可达 / c15efc25 13ff92b2 搜索入口经 SearchCard handle 打开)。
 * headroom 收放/子菜单/搜索入口/按钮组结构全部上游原样(headroom 参数偏离见行内注释)。
 * 上游 fix → 对本文件 apply patch。
 */
import Headroom from "headroom.js";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import SearchCard from "./SearchCard";
import type { SearchCardHandle } from "./SearchCard";
import { withBase } from "../lib/base"; // SEAM: 站内链接带主题 base 前缀
import ThemeButton from "./ThemeButton";
import KeyCard from "./KeyCard";
import AdminButton from "./AdminButton";
import { useRealTheme } from "./seams/theme";
import RssButton from "./RssButton";
import NavBarItem from "./NavBarItem";
import {
  HEADER_ACTION_LABELS,
  ICON_ACTION_BUTTON_CLASS,
} from "./navbar/a11y";
import { SEARCH_ICON_STROKE_WIDTH } from "./searchcard/a11y";
import { describeNavLink, withNavCurrentClass } from "./navbar/active";
import {
  NAV_BAR_ROW_CLASS,
  NAV_SITE_NAME_DESKTOP,
  NAV_SITE_NAME_DESKTOP_CLASS,
  NAV_SITE_NAME_MOBILE,
  NAV_SITE_NAME_MOBILE_CLASS,
} from "./navbar/layout";

/** 上游 api/getAllData.ts MenuItem 同形(平台菜单数据经 props 注入);
 *  inline-menuitem 规则的单一来源:消费方(NavBarItem / NavBarMobile / navbar/active.ts)从这里取。 */
export interface MenuItem {
  id: number;
  name: string;
  value: string;
  level: number;
  children?: MenuItem[];
}

/** 上游 utils/encode.ts encodeQuerystring 内联(分类名里的 % / # / ? 转义)。 */
// SEAM(inline-encodequerystring)
const encodeQuerystring = (s: string) => {
  if (!s) {
    return "";
  }
  return s
    .replace(/%/g, "%25")
    .replace(/#/g, "%23")
    .replace(/\//g, "%2F")
    .replace(/\?/g, "%3F");
};
export default function (props: {
  logo: string;
  logoDark: string;
  categories: { id: string; name: string }[]; // SEAM: 上游 string[](按名链接);平台路由按 id
  setOpen: (open: boolean) => void;
  isOpen: boolean;
  siteName: string;
  menus: MenuItem[];
  showSubMenu: "true" | "false";
  showAdminButton: "true" | "false";
  showFriends: "true" | "false";
  showRSS: "true" | "false";
  headerLeftContent: "siteName" | "siteLogo";
  defaultTheme: "dark" | "auto" | "light";
  subMenuOffset: number;
  openArticleLinksInNewWindow: boolean;
  /** 当前页路径(Astro.url.pathname);上游取自 useRouter().asPath。 */
  currentPath: string;
  /** 站点默认 palette;透传给 ThemeButton(切三态后恢复默认配色) */
  sitePalette?: string;
  /** 平台调色盘插入位(上游无;渲染在 ThemeButton 之后) */
  palettePicker?: ReactNode;
}) {
  const [showSearch, setShowSearch] = useState(false);
  const [headroom, setHeadroom] = useState<Headroom>();
  const searchCardRef = useRef<SearchCardHandle>(null);
  const theme = useRealTheme();
  // SEAM(router-aspath-current-path)
  const asPath = props.currentPath;

  const picUrl = useMemo(() => {
    if (theme.includes("dark") && props.logoDark && props.logoDark != "") {
      return props.logoDark;
    }
    return props.logo;
  }, [theme, props]);
  useEffect(() => {
    const el = document.querySelector("#nav");
    if (el && !headroom) {
      // 偏离上游默认参数(2026-10-04):tolerance 0/offset 0 时触摸板 ±1px
      // 抖动即翻转 pin/unpin,nav 高频闪动、上滑难以停住;offset 72 让首屏
      // 内不收起。down 8 抑制误收,up 4 保留快速弹出。
      const headroom = new Headroom(el as HTMLElement, {
        tolerance: { up: 4, down: 8 },
        offset: 72,
      });
      headroom.init();
      setHeadroom(headroom);
    }
    return () => {
      try {
        headroom?.destroy();
      } catch {
        // Ignore Headroom destroy errors if detached (upstream bd28bd98)
      }
    };
  }, [headroom, setHeadroom]);

  return (
    <>
      <SearchCard
        ref={searchCardRef}
        openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
        visible={showSearch}
        setVisible={setShowSearch}
      ></SearchCard>
      <div
        id="nav"
        className=" bg-white sticky top-0 dark:bg-dark nav-shadow dark:nav-shadow-dark"
        style={{ zIndex: 90 }}
      >
        {/* 上面的导航栏 */}
        <div
          className={`${NAV_BAR_ROW_CLASS} flex  items-center w-full border-b border-gray-200 h-14 dark:border-nav-dark`}
          style={{ height: 56 }}
        >
          <div
            data-nav-site-name={NAV_SITE_NAME_MOBILE}
            className={`${NAV_SITE_NAME_MOBILE_CLASS} cursor-pointer select-none dark:text-dark md:hidden`}
          >
            <a href={withBase("/")}>
              <div>{props.siteName}</div>
            </a>
          </div>
          <div className="nav-bar-leading mx-4 flex items-center">
            <button
              type="button"
              className={`${ICON_ACTION_BUTTON_CLASS} cursor-pointer block md:hidden`}
              aria-label={HEADER_ACTION_LABELS.menu}
              aria-expanded={props.isOpen}
              aria-controls="nav-mobile"
              onClick={() => {
                if (!props.isOpen) {
                  // 要打开
                  headroom?.pin();
                }
                props.setOpen(!props.isOpen);
              }}
            >
              <span>
                <svg
                  viewBox="0 0 1024 1024"
                  version="1.1"
                  xmlns="http://www.w3.org/2000/svg"
                  p-id="1340"
                  width="24"
                  height="24"
                  className="dark:text-dark fill-gray-600"
                  aria-hidden="true"
                >
                  <path
                    d="M904 160H120c-4.4 0-8 3.6-8 8v64c0 4.4 3.6 8 8 8h784c4.4 0 8-3.6 8-8v-64c0-4.4-3.6-8-8-8zM904 784H120c-4.4 0-8 3.6-8 8v64c0 4.4 3.6 8 8 8h784c4.4 0 8-3.6 8-8v-64c0-4.4-3.6-8-8-8zM904 472H120c-4.4 0-8 3.6-8 8v64c0 4.4 3.6 8 8 8h784c4.4 0 8-3.6 8-8v-64c0-4.4-3.6-8-8-8z"
                    p-id="1341"
                  ></path>
                </svg>
              </span>
            </button>
            {props.headerLeftContent == "siteLogo" && picUrl && (
              <div className="hidden md:block transform translate-x-2">
                <img
                  alt="site logo"
                  src={picUrl}
                  width={52}
                  height={52}
                  className=""
                />
              </div>
            )}
          </div>
          {props.headerLeftContent == "siteName" && (
            <a href={withBase("/")}>
              <div
                data-nav-site-name={NAV_SITE_NAME_DESKTOP}
                className={`${NAV_SITE_NAME_DESKTOP_CLASS} text-gray-800 cursor-pointer select-none text-lg dark:text-dark lg:text-xl font-medium  mr-4 hidden md:block`}
              >
                {props.siteName}
              </div>
            </a>
          )}
          {/* 第二个flex */}
          <div className="flex justify-between h-full flex-grow nav-content">
            <ul className=" md:flex h-full items-center  text-sm text-gray-600 dark:text-dark hidden">
              {props.menus.map((m) => {
                return <NavBarItem key={m.id} item={m} currentPath={asPath} />;
              })}
            </ul>
            <div className="flex nav-action ml-auto">
              <button
                type="button"
                onClick={() => {
                  searchCardRef.current?.openFromUserGesture();
                }}
                title={HEADER_ACTION_LABELS.search}
                aria-label={HEADER_ACTION_LABELS.search}
                className={`${ICON_ACTION_BUTTON_CLASS} flex group transform hover:scale-110 transition-all select-none cursor-pointer`}
              >
                <div className="flex items-center mr-0 sm:mr-2 hover:cursor-pointer   transition-all dark:text-dark fill-gray-600">
                  <svg
                    viewBox="0 0 1024 1024"
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    p-id="2305"
                    width="20"
                    height="20"
                    fill="currentColor"
                    stroke="currentColor"
                    strokeWidth={SEARCH_ICON_STROKE_WIDTH}
                    strokeLinejoin="round"
                    className="dark:text-dark fill-gray-600"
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
                </div>
                <div className="flex items-center ">
                  <KeyCard type="search"></KeyCard>
                </div>
              </button>
              <ThemeButton defaultTheme={props.defaultTheme} sitePalette={props.sitePalette} />
              {props.palettePicker}
              {props.showRSS == "true" && (
                <RssButton showAdminButton={props.showAdminButton == "true"} />
              )}
              {props.showAdminButton == "true" && <AdminButton />}
            </div>
          </div>
        </div>
        {Boolean(props.categories.length) && props.showSubMenu == "true" && (
          <div className="h-10 items-center hidden md:flex border-b border-gray-200 dark:border-nav-dark overflow-hidden">
            <div
              className="mx-5"
              style={{ width: 52 + props.subMenuOffset }}
            ></div>
            <ul className="flex h-full items-center text-sm text-gray-600 dark:text-dark ">
              {props.categories.map((catelog) => {
                const href = `/category/${encodeQuerystring(catelog.name)}`;
                const state = describeNavLink(href, asPath);
                return (
                  <li
                    key={catelog.id}
                    className={withNavCurrentClass(
                      "flex items-center h-full md:px-2 hover:text-gray-900 dark:hover:text-dark-hover transform hover:scale-110 cursor-pointer transition-all ua",
                      state.current
                    )}
                  >
                    <a href={withBase(href)} aria-current={state.ariaCurrent}>
                      <div>{catelog.name}</div>
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </>
  );
}
