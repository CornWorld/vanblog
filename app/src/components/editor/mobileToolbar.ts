import type { BytemdPlugin } from 'bytemd';

/**
 * Curated formatting toolbar for ByteMD tab mode (viewport/container < 800px,
 * upstream #504/#588). ByteMD `mode="auto"` replaces the desktop left toolbar
 * with Write/Preview tabs on narrow screens; this plugin mounts essential
 * formatting controls next to those tabs and removes them automatically in
 * split mode.
 */
export const MOBILE_TOOLBAR_CLASS = 'vanblog-mobile-toolbar';

export const MOBILE_TOOLBAR_ACTIONS = [
  { id: 'heading', title: '标题' },
  { id: 'bold', title: '粗体' },
  { id: 'italic', title: '斜体' },
  { id: 'quote', title: '引用' },
  { id: 'link', title: '链接' },
  { id: 'image', title: '图片' },
  { id: 'ul', title: '无序列表' },
  { id: 'code', title: '代码' },
] as const;

const HEADING_LEVELS = [
  { level: 1, title: '一级标题' },
  { level: 2, title: '二级标题' },
  { level: 3, title: '三级标题' },
] as const;

const ICONS: Record<string, string> = {
  bold: '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M4 2.5h4.6c1.9 0 3.2 1.1 3.2 2.7 0 1-.6 1.9-1.5 2.3 1.2.4 2 1.4 2 2.6 0 1.8-1.5 3-3.5 3H4V2.5zm2.1 4.4h2.2c.9 0 1.4-.5 1.4-1.2S9.2 4.6 8.3 4.6H6.1v2.3zm0 4.6h2.6c1 0 1.6-.5 1.6-1.3s-.6-1.3-1.6-1.3H6.1V11.5z"/></svg>',
  italic:
    '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M7.2 2.5h5.3v1.8H10.4l-2.2 7.4h1.8v1.8H4.7v-1.8h1.9l2.2-7.4H7.2V2.5z"/></svg>',
  quote:
    '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M3 4.5h4.2v5.2c0 1.8-1.3 3-3.1 3.3l-.5-1.6c.8-.2 1.4-.8 1.4-1.6H3V4.5zm6.3 0H13.5v5.2c0 1.8-1.3 3-3.1 3.3l-.5-1.6c.8-.2 1.4-.8 1.4-1.6H9.3V4.5z"/></svg>',
  link: '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M6.3 9.7a.75.75 0 0 1 0-1.1l2.4-2.4a2.2 2.2 0 1 1 3.1 3.1l-1.1 1.1a.75.75 0 0 1-1.1-1.1l1.1-1.1a.7.7 0 0 0-1-1L7.4 8.6a.75.75 0 0 1-1.1 0zm3.4-3.4a.75.75 0 0 1 0 1.1L7.3 9.8a2.2 2.2 0 1 1-3.1-3.1l1.1-1.1a.75.75 0 1 1 1.1 1.1L5.3 7.8a.7.7 0 1 0 1 1l2.3-2.4a.75.75 0 0 1 1.1 0z"/></svg>',
  image:
    '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M2.5 3.2h11a.8.8 0 0 1 .8.8v8a.8.8 0 0 1-.8.8h-11a.8.8 0 0 1-.8-.8v-8a.8.8 0 0 1 .8-.8zm1.2 1.5v6.2l2.6-2.4 1.6 1.5 2.4-2.7 2.8 3.6V4.7H3.7zm2.2 2.1a1.1 1.1 0 1 1 0-2.2 1.1 1.1 0 0 1 0 2.2z"/></svg>',
  ul: '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M3 3.6a1 1 0 1 1 0 2 1 1 0 0 1 0-2zm3 .4h7.2v1.6H6V4zm-3 3.4a1 1 0 1 1 0 2 1 1 0 0 1 0-2zm3 .4h7.2v1.6H6V7.8zm-3 3.4a1 1 0 1 1 0 2 1 1 0 0 1 0-2zm3 .4h7.2v1.6H6v-1.6z"/></svg>',
  code: '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="m5.7 3.6 1.1 1.1-3.2 3.3 3.2 3.3-1.1 1.1L1.3 8l4.4-4.4zm4.6 0L14.7 8l-4.4 4.4-1.1-1.1 3.2-3.3-3.2-3.3 1.1-1.1z"/></svg>',
};

export interface MobileToolbarContext {
  wrapText?: (before: string, after?: string) => void;
  replaceLines?: (fn: (line: string) => string) => void;
  appendBlock?: (content: string) => { line: number; ch: number } | void;
  editor?: { focus?: () => void };
}

export interface UploadedImage {
  url: string;
  alt?: string;
  title?: string;
}

export function isByteMDTabMode(root: ParentNode | null | undefined): boolean {
  if (!root || typeof root.querySelector !== 'function') {
    return false;
  }
  return Boolean(root.querySelector('.bytemd-toolbar-tab'));
}

export function applyToolbarAction(
  ctx: MobileToolbarContext | null | undefined,
  id: string,
  extra?: number,
): void {
  if (!ctx) return;
  const wrapText = typeof ctx.wrapText === 'function' ? ctx.wrapText.bind(ctx) : null;
  const replaceLines = typeof ctx.replaceLines === 'function' ? ctx.replaceLines.bind(ctx) : null;

  switch (id) {
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(extra) || 2));
      replaceLines?.((line) => {
        const text = String(line || '')
          .trim()
          .replace(/^#*/, '')
          .trim();
        return `${'#'.repeat(level)} ${text}`;
      });
      break;
    }
    case 'bold':
      wrapText?.('**');
      break;
    case 'italic':
      wrapText?.('*');
      break;
    case 'quote':
      replaceLines?.((line) => `> ${line}`);
      break;
    case 'link':
      wrapText?.('[', '](url)');
      break;
    case 'ul':
      replaceLines?.((line) => `- ${line}`);
      break;
    case 'code':
      wrapText?.('`');
      break;
    default:
      return;
  }
  ctx.editor?.focus?.();
}

export function insertUploadedImages(
  ctx: MobileToolbarContext | null | undefined,
  imgs: UploadedImage[] | null | undefined,
): void {
  if (!ctx || !Array.isArray(imgs) || imgs.length === 0 || typeof ctx.appendBlock !== 'function') {
    return;
  }
  const markdown = imgs
    .map(({ url, alt, title }) => `![${alt || ''}](${url || ''}${title ? ` "${title}"` : ''})`)
    .join('\n\n');
  ctx.appendBlock(markdown);
  ctx.editor?.focus?.();
}

function pickAndUploadImages(
  ctx: MobileToolbarContext,
  uploadImages?: (files: File[]) => Promise<Array<UploadedImage | null>>,
): void {
  if (typeof uploadImages !== 'function') {
    ctx.wrapText?.('![', '](url)');
    ctx.editor?.focus?.();
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.multiple = true;
  input.addEventListener('change', async () => {
    const files = Array.from(input.files || []);
    if (files.length === 0) return;
    const uploaded = (await uploadImages(files)).filter(
      (x): x is UploadedImage => Boolean(x && x.url),
    );
    insertUploadedImages(ctx, uploaded);
  });
  input.click();
}

function createHeadingSelect(ctx: MobileToolbarContext): HTMLSelectElement {
  const select = document.createElement('select');
  select.className = 'vanblog-mobile-heading';
  select.setAttribute('aria-label', '标题级别');
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '标题';
  select.appendChild(placeholder);
  for (const { level, title } of HEADING_LEVELS) {
    const option = document.createElement('option');
    option.value = String(level);
    option.textContent = title;
    select.appendChild(option);
  }
  select.addEventListener('change', () => {
    if (!select.value) return;
    applyToolbarAction(ctx, 'heading', Number(select.value));
    select.value = '';
  });
  return select;
}

function createToolButton(
  action: { id: string; title: string },
  onClick: () => void,
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'vanblog-mobile-tool';
  btn.title = action.title;
  btn.setAttribute('aria-label', action.title);
  btn.setAttribute('data-mobile-tool', action.id);
  btn.innerHTML = ICONS[action.id] || action.title;
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    onClick();
  });
  return btn;
}

export function createMobileToolbarElement(
  ctx: MobileToolbarContext,
  options?: { uploadImages?: (files: File[]) => Promise<Array<UploadedImage | null>> },
): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = MOBILE_TOOLBAR_CLASS;
  wrap.setAttribute('data-vanblog-mobile-toolbar', 'true');
  wrap.appendChild(createHeadingSelect(ctx));
  for (const action of MOBILE_TOOLBAR_ACTIONS) {
    if (action.id === 'heading') continue;
    wrap.appendChild(
      createToolButton(action, () => {
        if (action.id === 'image') {
          pickAndUploadImages(ctx, options?.uploadImages);
          return;
        }
        applyToolbarAction(ctx, action.id);
      }),
    );
  }
  return wrap;
}

export function syncMobileToolbar(
  root: ParentNode | null | undefined,
  createBar: () => Element | null,
): { mounted: boolean } {
  if (!root || typeof root.querySelector !== 'function') {
    return { mounted: false };
  }
  const left = root.querySelector('.bytemd-toolbar-left');
  if (!left) {
    return { mounted: false };
  }
  const existing = left.querySelector(`.${MOBILE_TOOLBAR_CLASS}`);
  if (isByteMDTabMode(root)) {
    if (!existing) {
      const bar = createBar();
      if (bar) left.appendChild(bar);
    }
    return { mounted: true };
  }
  if (existing) {
    existing.remove();
  }
  return { mounted: false };
}

export function mobileToolbarPlugin(options?: {
  uploadImages?: (files: File[]) => Promise<Array<UploadedImage | null>>;
}): BytemdPlugin {
  return {
    editorEffect(ctx) {
      if (!ctx || !ctx.root) return undefined;
      const createBar = () => createMobileToolbarElement(ctx, options);
      const sync = () => syncMobileToolbar(ctx.root, createBar);
      sync();

      const observers: Array<{ disconnect: () => void }> = [];
      if (typeof ResizeObserver === 'function') {
        const resize = new ResizeObserver(sync);
        resize.observe(ctx.root);
        observers.push(resize);
      }
      if (typeof MutationObserver === 'function') {
        const toolbar = ctx.root.querySelector('.bytemd-toolbar') || ctx.root;
        const mutate = new MutationObserver(sync);
        mutate.observe(toolbar, { childList: true, subtree: true });
        observers.push(mutate);
      }

      return () => {
        observers.forEach((o) => o.disconnect());
        ctx.root.querySelector(`.${MOBILE_TOOLBAR_CLASS}`)?.remove();
      };
    },
  };
}
