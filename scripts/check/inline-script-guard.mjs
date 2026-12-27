#!/usr/bin/env node
/**
 * Guard against large executable `<script is:inline>` blocks in admin pages.
 *
 * `eslint-plugin-astro` and `astro check` do not analyze `<script is:inline>`,
 * which let real bugs (e.g. CORN-17 #01 undefined `isNew`) pass CI with 0 errors.
 *
 * Policy:
 *   - Migrated high-risk pages (`edit/[id].astro`, `site.astro`) and any NEW
 *     admin page must keep non-JSON `<script is:inline>` blocks <= 20 lines
 *     (prefer standard bundled `<script>` + `<script is:inline type="application/json">`).
 *   - Untouched legacy admin pages are ratcheted at their current line count
 *     so they may shrink/migrate over time but never grow.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import process from 'node:process';
import { REPO_ROOT } from '../lib/js/common.mjs';

const ADMIN_DIR = join(REPO_ROOT, 'app/src/pages/admin');
const MAX_NEW_INLINE_LINES = 20;

// Ratchet baseline for legacy untouched admin pages (lines in executable is:inline block).
const LEGACY_RATCHET = new Map([
  ['backups.astro', 129],
  ['index.astro', 195],
  ['media.astro', 239],
  ['trash.astro', 116],
  ['users.astro', 95],
]);

/**
 * Brace- and quote-aware Astro `<script>` tag scanner. Handles arrow functions
 * (`=>`) and JSX expressions inside attributes like `set:html={tags.map(t => ...)}`.
 */
export function scanScriptTags(source) {
  const results = [];
  const lower = source.toLowerCase();
  let pos = 0;
  while (pos < source.length) {
    const start = lower.indexOf('<script', pos);
    if (start === -1) break;
    const afterName = source[start + 7];
    if (afterName && !/[\s/>]/.test(afterName)) {
      pos = start + 7;
      continue;
    }

    // Walk opening tag until unquoted, unbraced `>` or `/>`.
    let i = start + 7;
    let braceDepth = 0;
    let quote = null;
    let selfClosing = false;
    while (i < source.length) {
      const ch = source[i];
      if (quote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
      } else if (ch === '{') {
        braceDepth++;
      } else if (ch === '}' && braceDepth > 0) {
        braceDepth--;
      } else if (braceDepth === 0 && ch === '/' && source[i + 1] === '>') {
        selfClosing = true;
        i += 2;
        break;
      } else if (braceDepth === 0 && ch === '>') {
        i += 1;
        break;
      }
      i++;
    }

    const attrs = source.slice(start + 7, selfClosing ? i - 2 : i - 1);
    if (selfClosing) {
      pos = i;
      continue;
    }
    const closeIdx = lower.indexOf('</script>', i);
    if (closeIdx === -1) break;
    const body = source.slice(i, closeIdx);
    const line = source.slice(0, start).split('\n').length;
    results.push({ attrs, body, line });
    pos = closeIdx + '</script>'.length;
  }
  return results;
}

function walkAstro(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkAstro(full));
    else if (entry.name.endsWith('.astro')) out.push(full);
  }
  return out.sort();
}

export function checkAdminInlineScripts(adminDir = ADMIN_DIR) {
  const violations = [];
  for (const file of walkAstro(adminDir)) {
    const rel = relative(adminDir, file).replace(/\\/g, '/');
    const src = readFileSync(file, 'utf8');
    const limit = LEGACY_RATCHET.get(rel) ?? MAX_NEW_INLINE_LINES;
    for (const tag of scanScriptTags(src)) {
      if (!/\bis:inline\b/.test(tag.attrs)) continue;
      if (/application\/json/i.test(tag.attrs)) continue;
      const lines = tag.body.split('\n').length;
      if (lines > limit) {
        violations.push({
          file: `app/src/pages/admin/${rel}`,
          line: tag.line,
          lines,
          limit,
        });
      }
    }
  }
  return violations;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const violations = checkAdminInlineScripts();
  if (violations.length > 0) {
    console.error('❌ Executable <script is:inline> exceeds guard limit:');
    for (const v of violations) {
      console.error(
        `  - ${v.file}:${v.line}: ${v.lines} lines (limit ${v.limit}) — migrate to bundled <script> so astro check & eslint cover it`,
      );
    }
    process.exit(1);
  }
  console.log('✓ Admin inline-script guard OK');
}
