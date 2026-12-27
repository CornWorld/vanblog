/**
 * 上游 444429a9 的平台对应物(packages/website/utils/inlineStyle.ts)。
 * `<style>` 在 HTML 里是 raw text:`set:html` 直出的 customCss 只要含 `</style`(任意
 * 大小写、尾随空白/斜杠变体),就会提前闭合 style 元素,余文作为 HTML 注入页面。
 * 把结束标签开头的 `<` 换成 CSS 转义 `\3c `(CSS 规范解析回 `<`,样式语义不变),
 * 就无法提前结束元素。与上游同一正则 `/<(?=\/style[\t\n\f\r />])/gi`,不要改。
 * (上游返回 React 的 `{ __html }`;本仓 Astro `set:html` 直接吃字符串。)
 *
 * dreamcat 主题的同款注入点修复在独立仓 CornWorld/vanblog-theme-dreamcat
 * (src/lib/inlineStyle.ts,规范源;本树 themes/dreamcat/ 副本被 gitignore,
 * 由 scripts/dev/sync-dreamcat.sh 同步——不要直接改副本,会被覆盖)。
 */
export function inlineStyle(css: string): string {
  return css.replace(/<(?=\/style[\t\n\f\r />])/gi, '\\3c ');
}
