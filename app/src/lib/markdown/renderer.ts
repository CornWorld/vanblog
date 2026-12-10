import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import type { MarkdownRenderer } from '@astrojs/internal-helpers/markdown';
import { sharedMarkdownConfig } from './config';

let _renderer: MarkdownRenderer | null = null;
let _initPromise: Promise<MarkdownRenderer> | null = null;

/** Get (lazy init) Astro's official markdown renderer. Thread-safe. */
export function getRenderer(): Promise<MarkdownRenderer> {
  if (_renderer) return Promise.resolve(_renderer);
  if (!_initPromise) {
    _initPromise = createMarkdownProcessor(sharedMarkdownConfig).then((r) => {
      _renderer = r;
      return r;
    });
  }
  return _initPromise;
}

/** Convenience: markdown → HTML */
export async function renderMarkdown(md: string, fileURL?: URL) {
  const renderer = await getRenderer();
  const result = await renderer.render(md, fileURL ? { fileURL } : undefined);
  // Astro 在整条管线跑完后统计标题文字,把标题末尾永久链接的 `#` 也计了进去;对外给出去之前去掉。
  const { headings, ...metadata } = result.metadata;
  return {
    ...result,
    metadata: {
      ...metadata,
      headings: headings.map((h) => ({ ...h, text: h.text.replace(/#$/, "") })),
    },
  };
}
