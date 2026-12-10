/**
 * 渲染后的 Markdown HTML 的消毒:去掉能执行的元素和属性,再 set:html。
 * 平台管线开了原生 HTML(文章里可以直接写 <iframe>),所以渲染结果不能直接信任。
 *
 * 这是黑名单式的轻量消毒,与 vanblog 主题的 `lib/sanitizeHtml.ts` 是两套实现;
 * 合并到一处之前,base 的两个 Markdown 页面(文章、关于)至少共用这一份。
 */
export function sanitizeHtml(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe\s*>/gi, '')
    .replace(/<iframe\b[^>]*\/?>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object\s*>/gi, '')
    .replace(/<object\b[^>]*\/?>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '')
    .replace(/<base\b[^>]*\/?>/gi, '')
    .replace(/<meta\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z][a-z0-9_]*\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // 替换串保留收尾引号($2):只写 $1$2# 会把引号一起吃掉,
    // <a href="javascript:...">x</a> 变成 <a href="#>x</a>,属性值吞掉后面的整段标记。
    .replace(/(\s(?:href|src|xlink:href|action)\s*=\s*)(["'])\s*(?:javascript|vbscript)\s*:[^"'<]*\2/gi, '$1$2#$2')
    .replace(/\s+srcdoc\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}
