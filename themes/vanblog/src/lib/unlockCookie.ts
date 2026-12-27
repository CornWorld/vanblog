const THEME_MOUNT_RE = /^\/themes\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export function sanitizeBasePath(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.replace(/\/+$/, '');
  return THEME_MOUNT_RE.test(trimmed) ? trimmed : '';
}

/**
 * Resolve the Set-Cookie Path for a post unlock cookie.
 *
 * When a reader opens a locked post via its record ID (`/post/<recordId>`)
 * even though the post also has a custom slug (`pathname`), the browser URL
 * differs from the canonical slug passed by `UnLockCard`. Preferring the
 * validated `pagePath` keeps the cookie aligned with the actually visited URL
 * so refreshing stays unlocked (CORN-17 #58).
 */
export function resolveUnlockCookiePath(
  basePath: string,
  id: string,
  pagePath?: unknown,
): string {
  const safeBase = sanitizeBasePath(basePath);
  const prefix = `${safeBase}/post/`;
  if (
    typeof pagePath === 'string' &&
    pagePath.startsWith(prefix) &&
    pagePath.length > prefix.length &&
    pagePath.length <= 512 &&
    !/[\s;?#\\]/.test(pagePath) &&
    !pagePath.includes('..')
  ) {
    // Reject control chars; percent-encode non-ASCII if caller passed raw UTF-8.
    let hasCtrl = false;
    let asciiOnly = true;
    for (let i = 0; i < pagePath.length; i++) {
      const code = pagePath.charCodeAt(i);
      if (code < 0x21 || code === 0x7f) {
        hasCtrl = true;
        break;
      }
      if (code > 0x7e) asciiOnly = false;
    }
    if (!hasCtrl) {
      return asciiOnly ? pagePath : encodeURI(pagePath);
    }
  }
  const cleanId = id.replace(/^\/+/, '');
  return `${prefix}${encodeURIComponent(cleanId)}`;
}

export function parseSetCookieMeta(rawSetCookie: string): {
  name: string;
  value: string;
  maxAge: number;
  secure: boolean;
} | null {
  const parts = rawSetCookie.split(';').map((s) => s.trim());
  const pair = parts[0] || '';
  const eq = pair.indexOf('=');
  if (eq <= 0) return null;
  let maxAge = 86400 * 7;
  let secure = false;
  for (const attr of parts.slice(1)) {
    const lower = attr.toLowerCase();
    if (lower === 'secure') {
      secure = true;
    } else if (lower.startsWith('max-age=')) {
      const n = Number(attr.slice('max-age='.length));
      if (Number.isFinite(n) && n > 0) maxAge = Math.floor(n);
    }
  }
  return {
    name: pair.slice(0, eq).trim(),
    value: pair.slice(eq + 1).trim(),
    maxAge,
    secure,
  };
}
