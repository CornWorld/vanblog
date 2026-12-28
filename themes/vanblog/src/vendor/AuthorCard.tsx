/* UPSTREAM: packages/website/components/AuthorCard/index.tsx@4bb71dc160dc87164648d155e5b2e1217a6c6acc
 * SEAM: ThemeContext → html.dark 桥;next/link → <a> + withBase;SocialCard/
 * ProfileImage/useStickySidebar 为本目录 vendor 版(对齐上游 4bb71dc1 + bd28bd98)。
 * 上游 fix → apply patch。
 */
import { withBase } from "../lib/base";
import { useEffect, useMemo, useState } from "react";
import type { SocialItem } from "./seams/social";
import SocialCard from "./SocialCard";
import { ProfileImage } from "./ResilientImage";
import { useStickySidebar } from "./useStickySidebar";
export interface AuthorCardProps {
  author: string;
  desc: string;
  logo: string;
  logoDark: string;
  siteLogo?: string;
  postNum: number;
  catelogNum: number;
  tagNum: number;
  enableComment?: "true" | "false";
  socials: SocialItem[];
  showSubMenu: "true" | "false";
  showRSS: "true" | "false";
}

export default function (props: { option: AuthorCardProps }) {

  // SEAM: ThemeContext → html.dark + 平台 darkmodechange 事件桥(与 Reward 同法)。
  // SSR 与客户端首帧统一 "light" 避免暗色下水合 #418；挂载后同步 html.dark，
  // 并监听真正派发事件的 document.documentElement（非冒泡 CustomEvent）。
  const [theme, setTheme] = useState("light");
  useEffect(() => {
    const onChange = () => setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
    onChange();
    document.documentElement.addEventListener("darkmodechange", onChange);
    return () => document.documentElement.removeEventListener("darkmodechange", onChange);
  }, []);


  const logoUrl = useMemo(() => {
    if (
      theme.includes("dark") &&
      props.option.logoDark &&
      props.option.logoDark != ""
    ) {
      return props.option.logoDark;
    }
    return props.option.logo;
  }, [theme, props]);
  useStickySidebar("author-card", props.option.showSubMenu);
  return (
    <div id="author-card" className="sticky ">
      <div className="w-52 flex flex-col justify-center items-center bg-white pt-6  pb-4 card-shadow ml-2 dark:bg-dark dark:card-shadow-dark">
        <div className="px-10 flex flex-col justify-center items-center">
          <ProfileImage
            name={props.option.author}
            size={120}
            className="rounded-full object-cover dark:filter-dark"
            src={logoUrl}
            fallbackSrc={
              logoUrl === props.option.logoDark && props.option.logo
                ? props.option.logo
                : props.option.siteLogo
            }
            zoom
          />

          <div className="mt-2 font-semibold text-gray-600 mb-2 dark:text-dark">
            {props.option.author}
          </div>
          <div className="text-sm text-gray-500 mb-2 dark:text-dark-light">
            {props.option.desc}
          </div>
          <div className="flex">
            <a href={withBase("/timeline")}>
              <div className="group flex flex-col justify-center items-center text-gray-600 text-sm px-1 dark:text-dark ">
                <div className="group-hover:text-gray-900 font-bold group-hover:font-black dark:group-hover:text-dark-hover">
                  {props.option.postNum}
                </div>
                <div className="group-hover:text-gray-900 group-hover:font-normal text-gray-500 dark:text-dark-light dark:group-hover:text-dark-hover">
                  日志
                </div>
              </div>
            </a>
            <a href={withBase("/category")}>
              <div className="group flex flex-col justify-center items-center text-gray-600 text-sm px-1 dark:text-dark">
                <div className="group-hover:text-gray-900 font-bold group-hover:font-black dark:group-hover:text-dark-hover">
                  {props.option.catelogNum}
                </div>
                <div className="group-hover:text-gray-900 group-hover:font-normal text-gray-500 dark:text-dark-light dark:group-hover:text-dark-hover">
                  分类
                </div>
              </div>
            </a>
            <a href={withBase("/tag")}>
              <div className="group flex flex-col justify-center items-center text-gray-600 text-sm px-1 dark:text-dark">
                <div className="group-hover:text-gray-900 font-bold group-hover:font-black dark:group-hover:text-dark-hover">
                  {props.option.tagNum}
                </div>
                <div className=" group-hover:text-gray-900 group-hover:font-normal text-gray-500 dark:text-dark-light dark:group-hover:text-dark-hover">
                  标签
                </div>
              </div>
            </a>
          </div>
        </div>

        <div className="mt-4 w-full">
          <SocialCard socials={props.option.socials}></SocialCard>
        </div>
        {/* {props.option.showRSS == "true" && (
          <div className="mt-3 w-full flex justify-center">
            <a
              href={`/feed.xml`}
              rel="noreferrer"
              target="_blank"
              className="flex text-gray-500 px-2 py-1 dark:text-dark select-none cursor-pointer hover:bg-gray-200 dark:hover:bg-dark-light dark:hover:text-dark-r rounded-xs transition-all text-xs"
            >
              <RssLogo size={18} />
              <span className="ml-1 text-sm">RSS</span>
            </a>
          </div>
        )} */}
      </div>
    </div>
  );
}
