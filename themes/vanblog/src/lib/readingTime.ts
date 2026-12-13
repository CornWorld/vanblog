import { wordCount } from './wordCount';

export interface ReadingStats {
  words: number;
  minutes: number;
}

const DEFAULT_WORDS_PER_MINUTE = 300;

/**
 * Remove non-reading Markdown syntax noise (link/image URLs, HTML comments,
 * fenced code language tags) before counting words so URLs do not inflate
 * estimated reading time.
 */
function stripNonProseSyntax(markdown: string): string {
  return markdown
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^[ \t]*```[a-zA-Z0-9_-]*[ \t]*$/gm, ' ');
}

/**
 * Deterministic thousands separator (avoids SSR/browser Intl locale divergence
 * that could trigger React hydration mismatches).
 */
export function formatWordCount(words: number): string {
  const n = Math.max(0, Math.floor(words));
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function estimateReadingStats(
  markdown: string | null | undefined,
  wordsPerMinute = DEFAULT_WORDS_PER_MINUTE,
): ReadingStats {
  const raw = markdown ?? '';
  if (!raw.trim()) {
    return { words: 0, minutes: 0 };
  }
  const words = wordCount(stripNonProseSyntax(raw));
  if (words <= 0) {
    return { words: 0, minutes: 0 };
  }
  const wpm = wordsPerMinute > 0 ? wordsPerMinute : DEFAULT_WORDS_PER_MINUTE;
  const minutes = Math.max(1, Math.ceil(words / wpm));
  return { words, minutes };
}

export function formatReadingStats(stats: ReadingStats | null | undefined): string {
  if (!stats || stats.words <= 0) {
    return '';
  }
  const minutes = Math.max(1, Math.floor(stats.minutes || 1));
  return `${formatWordCount(stats.words)} 字 · 约 ${minutes} 分钟`;
}
