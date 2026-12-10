/* UPSTREAM: packages/website/components/AdminButton/index.tsx@81b868f4d568c8accff62b9c35d0e556d1e7970d
 * SEAM: /admin 为平台控制面板路径,与平台一致;label 常量取自 ./navbar/a11y(行内锚点)。
 * 2026-12-09 跟进到上游 81b868f4(0a467331:div + window.open → 真链接,键盘可达、带读屏名称)。
 * 上游 fix → 对本文件 apply patch。
 */
// SEAM(vendor-import-paths)
import { HEADER_ACTION_LABELS } from "./navbar/a11y";

export default function AdminButton() {
  return (
    <a
      href="/admin"
      target="_blank"
      rel="noopener noreferrer"
      className="hidden md:flex items-center cursor-pointer hover:scale-125 transform transition-all mr-4 sm:-ml-2 lg:ml-2 fill-gray-600 dark:text-dark"
      title={HEADER_ACTION_LABELS.admin}
      aria-label={HEADER_ACTION_LABELS.admin}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="20"
        height="20"
        viewBox="0 0 1024 1024"
        aria-hidden="true"
      >
        <path d="M204.928 286.464a4.476 4.476 0 1 0 572.928 0 4.476 4.476 0 1 0-572.928 0Z" />
        <path d="M869.312 523.264c-35.392-43.2-101.888-51.2-140.16-10.496C669.504 576.128 585.408 616 491.328 616c-83.264 0-158.976-31.04-216.832-82.048-43.84-38.656-112.64-23.36-145.472 25.024-49.28 72.768-78.4 160.064-78.4 254.72 0 19.072 1.28 37.76 3.648 56.064 11.904 90.56 96 154.24 187.264 154.24h539.392c100.544 0 183.744-77.824 191.232-178.048.768-10.624 1.216-21.376 1.216-32.192 0-110.464-39.168-211.328-104.064-290.496z" />
      </svg>
    </a>
  );
}
