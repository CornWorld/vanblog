/**
 * 站点总字数的口径,与 bytemd 编辑器状态栏的 `word-count` 一致(上游 34a53e92,
 * packages/server/src/utils/wordCount.ts 逐字):中日韩文字每个字算 1,拉丁/数字连续串算 1 个词;
 * Markdown 标点、空格、UTF-8 字节数都不算。此前时间轴用 content.length,中文文章的
 * 标点和英文会逐字符计入,总字数虚高。
 */
const WORD_COUNT_PATTERN =
  /[a-zA-Z0-9_\u0392-\u03c9\u00c0-\u00ff\u0600-\u06ff]+|[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3040-\u309f\uac00-\ud7af]+/g;

export function wordCount(input: string | null | undefined): number {
  const data = input ?? '';
  if (!data) {
    return 0;
  }
  const matches = data.match(WORD_COUNT_PATTERN);
  if (!matches) {
    return 0;
  }
  let count = 0;
  for (const token of matches) {
    if (token.charCodeAt(0) >= 0x4e00) {
      count += token.length;
    } else {
      count += 1;
    }
  }
  return count;
}
