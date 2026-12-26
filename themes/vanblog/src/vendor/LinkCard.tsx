/* UPSTREAM: packages/website/components/LinkCard/index.tsx@4bb71dc160dc87164648d155e5b2e1217a6c6acc
 * SEAM: LinkItem → seams/social;ProfileImage → 本目录 vendor 版;保留响应式
 * w-10 h-10 sm:w-16 sm:h-16 宽高与既有文案字重。上游 fix → apply patch。
 */
import type { LinkItem } from "./seams/social";
import { ProfileImage } from "./ResilientImage";

export default function (props: { link: LinkItem }) {
  return (
    <div>
      <a
        href={props.link.url}
        target="_blank"
        rel="referrer"
        style={{ overflow: "hidden" }}
        className="flex p-3 sm:p-4 dark:bg-dark-2 card-shadow dark:card-shadow-dark transition  sm:hover:-translate-y-2 hover:-translate-y-1 duration-300 "
      >
        <div className="mr-2 shrink-0 sm:mr-4 flex  items-center justify-center">
          <ProfileImage
            size={40}
            src={props.link.logo ?? ""}
            name={props.link.name}
            loading="lazy"
            className="rounded-full w-10 h-10 sm:w-16 sm:h-16 object-cover duration-500 transition-all dark:filter-dark"
          />
        </div>
        <div className="flex flex-col grow-0 overflow-hidden">
          <p
            title={props.link.name}
            className="text-sm sm:text-lg font-normal mb-1 dark:text-dark"
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {props.link.name}
          </p>
          <p
            title={props.link.desc}
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            className="text-xs sm:text-sm font-thin text-gray-600 dark:text-dark"
          >
            {props.link.desc}
          </p>
        </div>
      </a>
    </div>
  );
}
