/* UPSTREAM: packages/website/utils/articleExcerpt.ts@39bad44cc38a50cf45bf08c96ad9afc404a9bf1d
 * SEAM: 无 — 逐字搬运(上游 #410:无 <!-- more --> 时按 50 字符切分但不截断行内链接/图片)。
 * 上游 fix → 对本文件 apply patch。
 */

/**
 * Truncate article markdown for overview cards. Without `<!-- more -->`,
 * keep a 50-character budget, but if the cut splits an inline link or image,
 * include the rest of that construct so parse and href stay complete.
 */
export const DEFAULT_OVERVIEW_CHARS = 50;

export function articleOverviewMarkdown(
  content: string,
  maxChars: number = DEFAULT_OVERVIEW_CHARS
): string {
  if (!content) {
    return content;
  }
  const divider = findExcerptDivider(content);
  if (divider >= 0) {
    return content.slice(0, divider);
  }
  if (content.length <= maxChars) {
    return content;
  }
  return completeTruncatedInlineLinks(content, maxChars);
}

/**
 * Index of a real `<!-- more -->` divider, or -1. A marker inside a fenced
 * code block or an inline code span is documentation, not a divider
 * (upstream excerptSource, 5a518473; reimplemented without a Markdown
 * parser dependency).
 */
function findExcerptDivider(content: string): number {
  const masked = content.split("");
  const blank = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      if (masked[i] !== "\n") masked[i] = " ";
    }
  };
  let fenceChar = "";
  let fenceLen = 0;
  let lineStart = 0;
  for (const line of content.split("\n")) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (marker && (!fenceChar || (marker[1][0] === fenceChar && marker[1].length >= fenceLen))) {
      fenceChar = fenceChar ? "" : marker[1][0];
      fenceLen = fenceChar ? marker[1].length : 0;
      blank(lineStart, lineStart + line.length);
    } else if (fenceChar) {
      blank(lineStart, lineStart + line.length);
    }
    lineStart += line.length + 1;
  }
  const text = masked.join("");
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "`") {
      i++;
      continue;
    }
    let run = 1;
    while (text[i + run] === "`") run++;
    const close = text.indexOf("`".repeat(run), i + run);
    if (close < 0) break;
    blank(i, close + run);
    i = close + run;
  }
  const match = /(?:^|\n)[ \t]{0,3}(<!--\s*more\s*-->)/i.exec(masked.join(""));
  return match ? match.index + match[0].indexOf(match[1]) : -1;
}

function completeTruncatedInlineLinks(source: string, maxChars: number): string {
  let end = maxChars;
  for (const range of inlineLinkRanges(source)) {
    if (range.start < maxChars && range.end > maxChars) {
      end = Math.max(end, range.end);
    }
  }
  // Never leave half a Unicode character at the edge of a short card.
  if (/[\uD800-\uDBFF]/.test(source[end - 1])) end++;
  return source.slice(0, end);
}

function inlineLinkRanges(source: string): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  let i = 0;
  while (i < source.length) {
    const start = findLinkOpen(source, i);
    if (start === -1) {
      break;
    }
    const textClose = findMatchingRBracket(source, start);
    if (textClose === -1 || source[textClose + 1] !== "(") {
      i = start + 1;
      continue;
    }
    const destClose = findLinkCloseParen(source, textClose + 2);
    if (destClose === -1) {
      i = start + 1;
      continue;
    }
    ranges.push({ start, end: destClose + 1 });
    i = destClose + 1;
  }
  return ranges;
}

function findLinkOpen(source: string, from: number): number {
  for (let i = from; i < source.length; i++) {
    const c = source[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "`") {
      const close = source.indexOf("`", i + 1);
      if (close === -1) {
        return -1;
      }
      i = close;
      continue;
    }
    if (c === "[") {
      return i;
    }
    if (c === "!" && source[i + 1] === "[") {
      return i;
    }
  }
  return -1;
}

function findMatchingRBracket(source: string, openIdx: number): number {
  const bracketStart = source[openIdx] === "!" ? openIdx + 1 : openIdx;
  let depth = 0;
  for (let i = bracketStart; i < source.length; i++) {
    const c = source[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "`") {
      const close = source.indexOf("`", i + 1);
      if (close === -1) {
        return -1;
      }
      i = close;
      continue;
    }
    if (c === "[") {
      depth++;
    } else if (c === "]") {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function findLinkCloseParen(source: string, destStart: number): number {
  let i = skipSpace(source, destStart);
  if (i >= source.length) {
    return -1;
  }

  if (source[i] === "<") {
    const gt = indexOfUnescaped(source, ">", i + 1);
    if (gt === -1) {
      return -1;
    }
    i = gt + 1;
  } else {
    const destEnd = scanUnquotedDestination(source, i);
    if (destEnd === -1) {
      return -1;
    }
    if (source[destEnd] === ")" && destEnd === skipSpace(source, destEnd)) {
      return destEnd;
    }
    i = destEnd;
  }

  i = skipSpace(source, i);
  if (source[i] === '"' || source[i] === "'") {
    const q = source[i];
    const close = indexOfUnescaped(source, q, i + 1);
    if (close === -1) {
      return -1;
    }
    i = skipSpace(source, close + 1);
  } else if (source[i] === "(") {
    const close = indexOfUnescaped(source, ")", i + 1);
    if (close === -1) {
      return -1;
    }
    i = skipSpace(source, close + 1);
  }
  return source[i] === ")" ? i : -1;
}

function scanUnquotedDestination(source: string, start: number): number {
  let depth = 0;
  let i = start;
  if (i >= source.length) {
    return -1;
  }
  for (; i < source.length; i++) {
    const c = source[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === " " || c === "\t" || c === "\n") {
      break;
    }
    if (c === "(") {
      depth++;
    } else if (c === ")") {
      if (depth === 0) {
        return i;
      }
      depth--;
    }
  }
  return i === start ? -1 : i;
}

function skipSpace(source: string, i: number): number {
  while (i < source.length && (source[i] === " " || source[i] === "\t" || source[i] === "\n")) {
    i++;
  }
  return i;
}

function indexOfUnescaped(source: string, ch: string, from: number): number {
  for (let i = from; i < source.length; i++) {
    if (source[i] === "\\") {
      i++;
      continue;
    }
    if (source[i] === ch) {
      return i;
    }
  }
  return -1;
}
