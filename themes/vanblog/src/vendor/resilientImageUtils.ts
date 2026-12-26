/**
 * Pure helpers backing ResilientImage / ProfileImage (upstream 4bb71dc1).
 * Kept in a plain .ts module so Node's native TS test runner can exercise
 * fallback resolution and Unicode initial extraction directly.
 */

/** Return the first non-empty candidate URL that has not already failed. */
export function resolveImageCandidate(
  candidates: ReadonlyArray<string | null | undefined>,
  failed: ReadonlyArray<string> = [],
): string | undefined {
  for (const raw of candidates) {
    const url = typeof raw === "string" ? raw.trim() : "";
    if (url && !failed.includes(url)) {
      return url;
    }
  }
  return undefined;
}

/** Extract the first Unicode code point (safe for CJK & surrogate pairs) for avatar initials. */
export function profileInitial(name?: string | null): string {
  const trimmed = (name || "").trim();
  if (!trimmed) return "•";
  return Array.from(trimmed)[0]?.toUpperCase() || "•";
}
