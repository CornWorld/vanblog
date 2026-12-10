/* UPSTREAM: packages/website/components/NavBarMobile/index.tsx@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * SEAM: 1) next/link → <a> + withBase;2) MenuItem 从 NavBar.tsx 引用(同形内联类型的单一来源);
 * 3) next/router useRouter().asPath → currentPath prop(页面经 Astro 注入,SSR 即出 aria-current);4) 纯类型导入加 type。
 * 2026-12-09 跟进到上游 81b868f4(39644137:抽屉当前项 aria-current + .side-bar-item-current)。
 * react-burger-menu 抽屉行为原样(bm-* 样式见 styles/vendor/side-bar.css)。
 * 上游 fix → 对本文件 apply patch。
 */
import rbm from "react-burger-menu";
import { useCallback } from "react";
import type { ReactNode } from "react";
// react-burger-menu 为 CJS 包,Vite SSR 下命名导入不可用,经默认导出解构
const Menu = rbm.slide;
import type { MenuItem } from "./NavBar";
import type { NavItemState } from "./navbar/active";
import { describeNavItem, describeNavMenu, withNavCurrentClass } from "./navbar/active";
import { withBase } from "../lib/base"; // SEAM: 菜单内部链接带主题 base 前缀

export default function NavBarMobile(props: {
  isOpen: boolean;
  setIsOpen: (i: boolean) => void;
  showFriends: "true" | "false";
  showAdminButton: "true" | "false";
  menus: MenuItem[];
  /** 当前页路径(Astro.url.pathname);上游取自 useRouter().asPath。 */
  currentPath: string;
}) {
  // SEAM(router-aspath-current-path)
  const asPath = props.currentPath;
  const renderItem = useCallback(
    (item: MenuItem, state: NavItemState, isSub?: boolean) => {
      const cls = withNavCurrentClass(
        "side-bar-item dark:border-dark-2 dark:hover:bg-dark-2",
        state.current,
        "sidebar"
      );
      if (item.value.includes("http")) {
        return (
          <li className={cls} key={item.id}>
            <a
              className={`w-full inline-block  ${isSub ? "px-6" : "px-4"}`}
              target="_blank"
              href={item.value}
            >
              {item.name}
            </a>
          </li>
        );
      } else {
        return (
          <li className={cls} key={item.id}>
            <a href={withBase(item.value)} aria-current={state.ariaCurrent}>
              <div className={`w-full inline-block  ${isSub ? "px-8" : "px-4"}`}>
                {item.name}
              </div>
            </a>
          </li>
        );
      }
    },
    []
  );
  const renderLinks = useCallback(() => {
    const arr: ReactNode[] = [];
    const states = describeNavMenu(props.menus, asPath, "sidebar");
    props.menus.forEach((item, index) => {
      const state = states[index];
      arr.push(renderItem(item, state));
      if (item.children && item.children.length > 0) {
        item.children.forEach((i, childIndex) => {
          arr.push(
            renderItem(
              i,
              state.children?.[childIndex] ??
                describeNavItem(i, asPath, "sidebar"),
              true
            )
          );
        });
      }
    });
    return arr;
  }, [props, asPath, renderItem]);
  return (
    <>
      <div>
        <Menu
          id="nav-mobile"
          disableAutoFocus={true}
          customCrossIcon={false}
          customBurgerIcon={false}
          isOpen={props.isOpen}
          onStateChange={(state) => {
            if (state.isOpen) {
              // 要打开
              document.body.style.overflow = "hidden";
            } else {
              document.body.style.overflow = "auto";
            }

            props.setIsOpen(state.isOpen);
          }}
        >
          <ul
            onClick={() => {
              document.body.style.overflow = "auto";
              props.setIsOpen(false);
            }}
            className=" sm:flex h-full items-center  text-sm text-gray-600 hidden divide-y divide-dashed divide-gray-200 dark:text-dark "
          >
            {renderLinks()}
            {props.showAdminButton == "true" && (
              <li
                className="side-bar-item dark:border-dark-2 dark:hover:bg-dark-2"
                key={"rss-phone-nav-btn"}
              >
                <a
                  className="w-full inline-block px-4 "
                  target="_blank"
                  href={"/admin"}
                >
                  {"后台"}
                </a>
              </li>
            )}
          </ul>
        </Menu>
      </div>
    </>
  );
}
