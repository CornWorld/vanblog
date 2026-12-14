export interface TextSegment {
  text: string;
  match: boolean;
}

/**
 * Split text into alternating plain/matched segments (case-insensitive) for
 * safe React/Astro `<mark>` rendering without `dangerouslySetInnerHTML`.
 */
export function splitHighlightSegments(
  text: string | null | undefined,
  query: string | null | undefined,
): TextSegment[] {
  const src = text ?? '';
  if (!src) return [];
  const q = (query ?? '').trim();
  if (!q) return [{ text: src, match: false }];

  const lowerSrc = src.toLowerCase();
  const lowerQ = q.toLowerCase();
  const qLen = lowerQ.length;
  if (qLen === 0) return [{ text: src, match: false }];

  const out: TextSegment[] = [];
  let cursor = 0;
  while (cursor < src.length) {
    const idx = lowerSrc.indexOf(lowerQ, cursor);
    if (idx < 0) {
      out.push({ text: src.slice(cursor), match: false });
      break;
    }
    if (idx > cursor) {
      out.push({ text: src.slice(cursor, idx), match: false });
    }
    out.push({ text: src.slice(idx, idx + qLen), match: true });
    cursor = idx + qLen;
  }
  return out;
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
