/* UPSTREAM: packages/website/components/NavBar/item.tsx@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * UPSTREAM: packages/website/api/getAllData.ts@4b488500be8100b19772ec00d8315f343a6ac21e
 * SEAM: 1) next/link → <a> + withBase(MPA 整页导航;style={{height:"100%"}} 随迁到 <a>);
 * 2) MenuItem 类型取自 ./NavBar(上游 api/getAllData,同形内联类型的单一来源);3) 纯类型导入加 type。
 * 2026-12-09 跟进到上游 81b868f4(39644137:当前项 aria-current + 选中态类,状态由 ./navbar/active.ts 算)。
 * 上游 fix → 对本文件 apply patch。
 */
import { useMemo, useState } from "react";
import type { MouseEventHandler, ReactNode } from "react";
import type { MenuItem } from "./NavBar";
import type { NavItemState } from "./navbar/active";
import { describeNavItem, withNavCurrentClass } from "./navbar/active";
import { withBase } from "../lib/base"; // SEAM: 菜单内部链接带主题 base 前缀

function LinkItemAtom(props: {
  item: MenuItem;
  state: NavItemState;
  variant: "underline" | "fill";
  onMouseEnter?: MouseEventHandler<HTMLLIElement>;
  onMouseLeave?: MouseEventHandler<HTMLLIElement>;
  children?: ReactNode;
  clsA?: string;
  cls?: string;
}) {
  const { item, state } = props;
  const cls = withNavCurrentClass(
    props.cls
      ? props.cls
      : `nav-item transform hover:scale-110 dark:border-nav-dark  dark:transition-all ua`,
    state.current,
    props.variant
  );
  const clsA = `h-full flex items-center px-2 md:px-4 `;
  if (item.value.includes("http")) {
    return (
      <li
        onMouseEnter={props?.onMouseEnter}
        onMouseLeave={props?.onMouseLeave}
        key={item.id}
        className={cls}
      >
        <a
          className={props.clsA ? props.clsA : clsA}
          href={item.value}
          target="_blank"
        >
          {item.name}
        </a>
        {props?.children}
      </li>
    );
  } else {
    return (
      <li
        onMouseEnter={props?.onMouseEnter}
        onMouseLeave={props?.onMouseLeave}
        key={item.id}
        className={cls}
      >
        <a
          href={withBase(item.value)}
          style={{ height: "100%" }}
          aria-current={state.ariaCurrent}
        >
          <div className={props.clsA ? props.clsA : clsA}>{item.name}</div>
        </a>
      </li>
    );
  }
}

function LinkItemWithChildren(props: {
  item: MenuItem;
  state: NavItemState;
}) {
  const { item, state } = props;
  const [hover, setHover] = useState(false);
  const [hoverSub, setHoverSub] = useState(false);
  const show = useMemo(() => {
    return hover || hoverSub;
  }, [hover, hoverSub]);

  return (
    <>
      <div className="h-full relative">
        <LinkItemAtom
          item={item}
          state={state}
          variant="underline"
          onMouseEnter={() => {
            setHover(true);
          }}
          onMouseLeave={() => {
            setHover(false);
          }}
        />

        <div
          className="card-shadow bg-white block transition-all dark:text-dark dark:bg-dark-1 dark:card-shadow-dark"
          style={{
            position: "absolute",
            minWidth: 100,
            top: 50,
            left: "-4px",
            transform: show ? "scale(100%)" : "scale(0)",
            zIndex: 80,
          }}
          onMouseEnter={() => {
            setHoverSub(true);
          }}
          onMouseLeave={() => {
            setHoverSub(false);
          }}
        >
          {item.children?.map((c, index) => {
            const childState =
              state.children?.[index] ?? describeNavItem(c, "", "fill");
            return (
              <LinkItemAtom
                item={c}
                state={childState}
                variant="fill"
                key={c.id}
                clsA={"h-full flex items-center px-2 md:px-4 py-2 "}
                cls={
                  "transition-all cursor-pointer flex items-center h-full hover:bg-gray-300 transition-all dark:hover:bg-dark-2  dark:text-dark dark:hover:text-dark-hover"
                }
              />
            );
          })}
        </div>
      </div>
    </>
  );
}

export default function (props: { item: MenuItem; currentPath: string }) {
  const { item, currentPath } = props;
  const state = describeNavItem(item, currentPath);
  if (!item.children) {
    return <LinkItemAtom item={item} state={state} variant="underline" />;
  } else {
    return <LinkItemWithChildren item={item} state={state} />;
  }
}
