export interface TextSegment {
  text: string;
  match: boolean;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Split text into alternating plain/matched segments (case-insensitive) for
 * safe React/Astro `<mark>` rendering without `dangerouslySetInnerHTML`.
 *
 * Uses a Unicode case-insensitive RegExp directly against `src` so characters
 * whose UTF-16 length expands under `.toLowerCase()` (e.g. U+0130 `İ` -> `i\u0307`)
 * never shift highlight slice indices.
 */
export function splitHighlightSegments(
  text: string | null | undefined,
  query: string | null | undefined,
): TextSegment[] {
  const src = text ?? '';
  if (!src) return [];
  const q = (query ?? '').trim();
  if (!q) return [{ text: src, match: false }];

  const re = new RegExp(escapeRegExp(q), 'giu');
  const out: TextSegment[] = [];
  let cursor = 0;
  for (const m of src.matchAll(re)) {
    const idx = m.index ?? -1;
    const hit = m[0];
    if (idx < 0 || !hit) continue;
    if (idx > cursor) {
      out.push({ text: src.slice(cursor, idx), match: false });
    }
    out.push({ text: hit, match: true });
    cursor = idx + hit.length;
  }
  if (cursor < src.length) {
    out.push({ text: src.slice(cursor), match: false });
  }
  return out.length > 0 ? out : [{ text: src, match: false }];
}

export function isEditableTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    getAttribute?: (name: string) => string | null;
  };
  if (el.isContentEditable === true) return true;
  if (typeof el.getAttribute === 'function' && el.getAttribute('contenteditable') === 'true') {
    return true;
  }
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/**
 * Open search on bare `/` keypress when dialog is closed and focus is outside
 * editable form controls (GitHub / MDN / Docs convention).
 */
export function shouldOpenSearchOnSlash(
  ev: {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    target?: unknown;
  },
  visible: boolean,
): boolean {
  if (visible) return false;
  if (ev.key !== '/' || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
  return !isEditableTarget(ev.target);
}
