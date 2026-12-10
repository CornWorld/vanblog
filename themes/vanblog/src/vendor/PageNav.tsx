/* UPSTREAM: packages/website/components/PageNav/index.tsx@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * UPSTREAM: packages/website/components/PageNav/render.tsx@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * SEAM: 1) next/link → <a> + withBase(next-link-to-a);2) useRouter().push → window.location.assign(withBase(href))(router-push-location-assign,MPA 整页导航);
 * 3) core/classes/a11y/jump 拆在 ./pagenav/(逐字,各有台账条目),本文件 = index.tsx + render.tsx 的渲染合并;
 * 4) 类型导入加 type、FormEvent → SubmitEvent(逐文件行内锚点);5) 页码直达与左右键导航要水合才生效(上游 Next 页面天然水合):页面侧以 client:idle 挂载;未水合时页码链接照常可点。
 * 上游 fix → 对本文件 apply patch。
 */
// SEAM(type-only-imports) SEAM(react19-event-types)
import type { CSSProperties, KeyboardEvent, SubmitEvent } from "react";
import { useState } from "react";
import { withBase } from "../lib/base";
import {
  PAGE_NAV_ITEM_ATTR,
  PAGE_NAV_LABEL,
  describePageNav,
  handlePageNavKeyDown,
} from "./pagenav/a11y";
import type { PageNavNode } from "./pagenav/a11y";

import { calItemList, shouldShowPageNav } from "./pagenav/core";
import type { PageItem, PageNavProps } from "./pagenav/core";
import {
  pageNavControlClass,
  pageNavEllipsisCls,
  pageNavJumpFormCls,
  pageNavJumpGoCls,
  pageNavJumpInputCls,
  pageNavNumberClass,
} from "./pagenav/classes";
import {
  PAGE_NAV_JUMP_GO_LABEL,
  PAGE_NAV_JUMP_INPUT_ATTR,
  PAGE_NAV_JUMP_INPUT_ID,
  PAGE_NAV_JUMP_INPUT_LABEL,
  PAGE_NAV_JUMP_LABEL,
  PAGE_NAV_JUMP_PREFIX,
  PAGE_NAV_JUMP_UNIT,
  describePageNavJump,
  handlePageNavJumpKeyDown,
  handlePageNavJumpSubmit,
  shouldShowPageNavJump,
} from "./pagenav/jump";

const commonStyle: CSSProperties = {
  height: "28px",
  width: "28px",
  borderRadius: "4px",
  fontSize: "14px",
};

const renderNode = (node: PageNavNode) => {
  if (node.kind === "ellipsis") {
    return (
      <span aria-hidden="true">
        <div style={commonStyle} className={pageNavEllipsisCls}>
          {node.content}
        </div>
      </span>
    );
  }
  if (node.kind === "disabled") {
    return (
      <span aria-disabled="true" aria-label={node.ariaLabel}>
        <div style={commonStyle} className={pageNavControlClass(true)}>
          {node.content}
        </div>
      </span>
    );
  }
  const innerClass =
    node.type === "link" || node.type === "link-cur"
      ? pageNavNumberClass(node.type === "link-cur")
      : pageNavControlClass(false);
  return (
    <a
      href={withBase(node.href as string)}
      aria-current={node.ariaCurrent}
      aria-label={node.ariaLabel}
      {...{ [PAGE_NAV_ITEM_ATTR]: "" }}
    >
      <div style={commonStyle} className={innerClass}>
        {node.content}
      </div>
    </a>
  );
};

const onPageNavKeyDown = (event: KeyboardEvent<HTMLElement>) => {
  handlePageNavKeyDown(event);
};

const PageNavJump = (props: PageNavProps) => {
  const [raw, setRaw] = useState("");
  const model = describePageNavJump(props);
  const go = (href: string) => {
    // SEAM(router-push-location-assign)
    window.location.assign(withBase(href));
  };
  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    handlePageNavJumpSubmit(event, raw, props, go);
  };
  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    handlePageNavJumpKeyDown(event, raw, props, go);
  };
  return (
    <form
      className={pageNavJumpFormCls}
      aria-label={PAGE_NAV_JUMP_LABEL}
      noValidate
      onSubmit={onSubmit}
    >
      <label htmlFor={PAGE_NAV_JUMP_INPUT_ID}>{PAGE_NAV_JUMP_PREFIX}</label>
      <input
        id={PAGE_NAV_JUMP_INPUT_ID}
        type="number"
        min={model.input.min}
        max={model.input.max}
        step={model.input.step}
        inputMode="numeric"
        aria-label={PAGE_NAV_JUMP_INPUT_LABEL}
        className={pageNavJumpInputCls}
        value={raw}
        onChange={(event) => setRaw(event.target.value)}
        onKeyDown={onInputKeyDown}
        {...{ [PAGE_NAV_JUMP_INPUT_ATTR]: "" }}
      />
      <span aria-hidden="true">{PAGE_NAV_JUMP_UNIT}</span>
      <button type="submit" aria-label={PAGE_NAV_JUMP_GO_LABEL} className={pageNavJumpGoCls}>
        {PAGE_NAV_JUMP_GO_LABEL}
      </button>
    </form>
  );
};

export const RenderItemList = (props: { items: PageItem[]; jump?: PageNavProps }) => {
  const nodes = describePageNav(props.items);
  const jump = props.jump;
  const showJump =
    jump != null && shouldShowPageNavJump(jump.total, jump.pageSize);
  return (
    <nav aria-label={PAGE_NAV_LABEL} onKeyDown={onPageNavKeyDown}>
      <div className="inline-flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
        <ul
          role="list"
          className="inline-flex list-none justify-center space-x-2 p-0 m-0 text-center"
        >
          {nodes.map((node, index) => (
            <li
              key={`pagenav-${node.type}-${node.page}-${index}`}
              className="inline-flex"
              aria-hidden={node.ariaHidden || undefined}
            >
              {renderNode(node)}
            </li>
          ))}
        </ul>
        {showJump && jump ? <PageNavJump {...jump} /> : null}
      </div>
    </nav>
  );
};

export default function (props: PageNavProps) {
  return shouldShowPageNav(props.total, props.pageSize) ? (
    <div className="mt-4">
      <div>
        <RenderItemList items={calItemList(props)} jump={props}></RenderItemList>
      </div>
    </div>
  ) : (
    <div></div>
  );
}
