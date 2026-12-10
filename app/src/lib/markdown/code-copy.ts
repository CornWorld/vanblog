/**
 * 代码复制按钮的客户端行为。管线给每个代码块输出 `.code-block-wrapper` 里的
 * `<button class="code-copy-btn">`(见 `./plugins/rehype-code-block.ts`),点击要由
 * 渲染方在客户端绑:主题布局、后台编辑器预览都调这里,反馈样式只有一份。
 */

/**
 * 按钮对应的代码:外层 `.code-block-wrapper` 里的 `<code>` 的文字。
 * 管线没有把行号写进文本(行号列由主题 CSS 画),所以 `textContent` 就是源码;
 * 自己取 `code.textContent` 的主题拿到的也是干净的。
 */
export function readCodeText(btn: Element): string {
  return btn.closest(".code-block-wrapper")?.querySelector("code")?.textContent ?? "";
}

/** 复制按钮对应的代码到剪贴板。没有代码或拿不到剪贴板(非安全上下文)时返回 false。 */
export async function copyCode(btn: Element): Promise<boolean> {
  const text = readCodeText(btn);
  if (!text || !navigator.clipboard) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const restoreTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

/** 复制成功后按钮短暂显示 ✓,再恢复成 idleText(图标按钮传空串)。 */
export async function copyWithFeedback(btn: Element, idleText = ""): Promise<void> {
  if (!(await copyCode(btn))) return;
  clearTimeout(restoreTimers.get(btn));
  btn.textContent = "✓";
  restoreTimers.set(
    btn,
    setTimeout(() => {
      btn.textContent = idleText;
    }, 1200),
  );
}
