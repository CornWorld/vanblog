import type { BytemdPlugin } from 'bytemd';

/**
 * Optional editor helper for CommonMark soft line breaks (upstream #311/#593).
 *
 * When enabled (default OFF, persisted per-browser in localStorage), pressing
 * Enter or pasting multi-line prose appends two trailing spaces so Markdown
 * renders `<br>` without manual trailing spaces. Skips code fences, headings,
 * horizontal rules, container directives, HTML comments, and indented code.
 */
export const SOFT_BREAKS_STORAGE_KEY = 'vanblog-editor-soft-breaks';

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;
const ATX_HEADING_RE = /^\s{0,3}#{1,6}(?:\s|$)/;
const THEMATIC_RE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const CONTAINER_RE = /^\s{0,3}:{3,}/;
const HTML_COMMENT_RE = /^\s*<!--/;
const SETEXT_RE = /^\s{0,3}(?:=+|-+)\s*$/;
const INDENTED_CODE_RE = /^(?: {4}|\t)/;

export function isSoftLineBreaksEnabled(value: unknown): boolean {
  return value === true || value === 'open' || value === 'true';
}

export function readSoftBreakPref(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SOFT_BREAKS_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeSoftBreakPref(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SOFT_BREAKS_STORAGE_KEY, enabled ? 'true' : 'false');
    }
  } catch {
    /* ignore storage errors */
  }
}

export interface CodeFenceState {
  char: '`' | '~';
  length: number;
}

const FENCE_OPEN_RE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^\s{0,3}(`{3,}|~{3,})\s*$/;

function stepCodeFence(line: unknown, current: CodeFenceState | null): { next: CodeFenceState | null; isFenceLine: boolean } {
  const text = String(line || '');
  if (!current) {
    const m = FENCE_OPEN_RE.exec(text);
    if (!m) return { next: null, isFenceLine: false };
    const marker = m[1];
    const info = m[2] ?? '';
    const ch = marker[0] as '`' | '~';
    // CommonMark: backtick fence info strings cannot contain backticks.
    if (ch === '`' && info.includes('`')) return { next: null, isFenceLine: false };
    return { next: { char: ch, length: marker.length }, isFenceLine: true };
  }
  const m = FENCE_CLOSE_RE.exec(text);
  if (m && m[1][0] === current.char && m[1].length >= current.length) {
    return { next: null, isFenceLine: true };
  }
  return { next: current, isFenceLine: false };
}

export function isFenceToggle(line: unknown): boolean {
  return FENCE_RE.test(String(line || ''));
}

export function getCodeFenceStateFromDoc(
  getLine: (idx: number) => string | undefined,
  lineCount: number,
  lineIndex: number,
): CodeFenceState | null {
  let fence: CodeFenceState | null = null;
  const last = Math.min(Math.max(0, lineIndex), Number(lineCount) || 0);
  for (let i = 0; i < last; i += 1) {
    fence = stepCodeFence(getLine(i), fence).next;
  }
  return fence;
}

export function isInsideCodeFenceFromDoc(
  getLine: (idx: number) => string | undefined,
  lineCount: number,
  lineIndex: number,
): boolean {
  return getCodeFenceStateFromDoc(getLine, lineCount, lineIndex) !== null;
}

export function isStructuralBreak(line: unknown): boolean {
  const text = String(line || '');
  if (!text || /^\s*$/.test(text)) {
    return true;
  }
  return (
    isFenceToggle(text) ||
    ATX_HEADING_RE.test(text) ||
    THEMATIC_RE.test(text) ||
    CONTAINER_RE.test(text) ||
    HTML_COMMENT_RE.test(text) ||
    SETEXT_RE.test(text)
  );
}

export function shouldCompleteSoftBreak(
  line: unknown,
  options: { inCodeFence?: boolean } = {},
): boolean {
  const text = String(line || '');
  if (options.inCodeFence) return false;
  if (!text || /^\s*$/.test(text)) return false;
  if (/ {2}$/.test(text) || /\\$/.test(text)) return false;
  if (isFenceToggle(text) || ATX_HEADING_RE.test(text) || THEMATIC_RE.test(text)) {
    return false;
  }
  if (CONTAINER_RE.test(text) || HTML_COMMENT_RE.test(text) || INDENTED_CODE_RE.test(text)) {
    return false;
  }
  return true;
}

export function completeSoftBreakLine(
  line: string,
  options: { inCodeFence?: boolean } = {},
): string {
  if (!shouldCompleteSoftBreak(line, options)) {
    return line;
  }
  return String(line).replace(/[ \t]+$/, '') + '  ';
}

export function completeSoftBreaks(text: string, enabled: unknown): string {
  if (!isSoftLineBreaksEnabled(enabled) || typeof text !== 'string') {
    return text;
  }
  const lines = text.split('\n');
  let fence: CodeFenceState | null = null;
  const out = lines.map((line, index) => {
    const step = stepCodeFence(line, fence);
    fence = step.next;
    if (step.isFenceLine) {
      return line;
    }
    const next = lines[index + 1];
    if (next === undefined || isStructuralBreak(next)) {
      return line;
    }
    return completeSoftBreakLine(line, { inCodeFence: fence !== null });
  });
  return out.join('\n');
}

export function shouldHandleSoftBreakChange(change: {
  origin?: string;
  text?: string[];
} | null | undefined): boolean {
  if (!change || typeof change !== 'object') return false;
  const { origin, text } = change;
  if (origin === 'setValue' || origin === 'undo' || origin === 'redo') {
    return false;
  }
  if (!Array.isArray(text) || text.length < 2) {
    return false;
  }
  const isPureNewline = text.length === 2 && text[0] === '' && text[1] === '';
  if (isPureNewline) {
    return true;
  }
  return origin === 'paste' || origin === 'drop';
}

export function applySoftBreaksToChange(input: {
  enabled: unknown;
  changeText?: string[];
  origin?: string;
  linePrefix?: string;
  inCodeFence?: boolean;
  codeFenceState?: CodeFenceState | null;
}): string[] | null {
  if (!isSoftLineBreaksEnabled(input.enabled)) return null;
  const changeText = input.changeText;
  if (!shouldHandleSoftBreakChange({ origin: input.origin, text: changeText }) || !changeText) {
    return null;
  }

  const next = changeText.slice();
  const prefix = String(input.linePrefix || '');
  let fence: CodeFenceState | null =
    input.codeFenceState !== undefined
      ? input.codeFenceState
      : input.inCodeFence
        ? { char: '`', length: 3 }
        : null;

  const firstFull = prefix + next[0];
  const firstNext = next.length > 1 ? next[1] : '';
  const isPureNewline = next.length === 2 && next[0] === '' && next[1] === '';
  const firstStep = stepCodeFence(firstFull, fence);
  fence = firstStep.next;
  if (
    !firstStep.isFenceLine &&
    shouldCompleteSoftBreak(firstFull, { inCodeFence: fence !== null }) &&
    (isPureNewline || !isStructuralBreak(firstNext))
  ) {
    next[0] = completeSoftBreakLine(firstFull, { inCodeFence: fence !== null }).slice(prefix.length);
  }

  for (let i = 1; i < next.length - 1; i += 1) {
    const step = stepCodeFence(next[i], fence);
    fence = step.next;
    if (!step.isFenceLine && !isStructuralBreak(next[i + 1])) {
      next[i] = completeSoftBreakLine(next[i], { inCodeFence: fence !== null });
    }
  }

  for (let i = 0; i < next.length; i += 1) {
    if (next[i] !== changeText[i]) {
      return next;
    }
  }
  return null;
}

interface CodeMirrorChange {
  from: { line: number; ch: number };
  to: { line: number; ch: number };
  text: string[];
  origin?: string;
  update?: (
    from: { line: number; ch: number },
    to: { line: number; ch: number },
    text: string[],
  ) => void;
}

interface CodeMirrorLike {
  getLine: (idx: number) => string;
  lineCount: () => number;
  on: (event: string, fn: (cm: CodeMirrorLike, change: CodeMirrorChange) => void) => void;
  off: (event: string, fn: (cm: CodeMirrorLike, change: CodeMirrorChange) => void) => void;
}

export function softLineBreaksPlugin(options: {
  getEnabled: () => boolean;
}): BytemdPlugin {
  return {
    editorEffect(ctx) {
      const cm = ctx?.editor as unknown as CodeMirrorLike | undefined;
      if (!cm || typeof cm.on !== 'function') {
        return undefined;
      }
      const onBeforeChange = (instance: CodeMirrorLike, change: CodeMirrorChange) => {
        if (!options.getEnabled()) return;
        const line = String(instance.getLine(change.from.line) || '');
        const linePrefix = line.slice(0, change.from.ch);
        const fenceState = getCodeFenceStateFromDoc(
          (i) => instance.getLine(i),
          instance.lineCount(),
          change.from.line,
        );
        const next = applySoftBreaksToChange({
          enabled: true,
          changeText: change.text,
          origin: change.origin,
          linePrefix,
          inCodeFence: fenceState !== null,
          codeFenceState: fenceState,
        });
        if (next && typeof change.update === 'function') {
          change.update(change.from, change.to, next);
        }
      };
      cm.on('beforeChange', onBeforeChange);
      return () => {
        cm.off?.('beforeChange', onBeforeChange);
      };
    },
  };
}
