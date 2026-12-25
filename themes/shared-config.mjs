// Shared Astro configuration for all themes (base, vanblog, user themes).
//
// Keeping the common config in a single module means a change (e.g. a new
// cache rule, Vite option or server setting) only has to be made once instead
// of being duplicated across every theme directory.

import { defineConfig, memoryCache } from 'astro/config';
import { readFileSync } from 'node:fs';
import node from '@astrojs/node';
import mdx from '@astrojs/mdx';
import tailwindcss from '@tailwindcss/vite';
import packs from '../app/integrations/packs/index.mjs';
import themes from '../app/integrations/themes/index.mjs';

/**
 * Resolve the theme name, preferring the `VANBLOG_THEME_NAME` environment
 * variable and falling back to the `name` field of the theme's theme.json.
 *
 * Fails fast with a clear message instead of crashing with an unhelpful stack
 * trace or silently producing `/themes/undefined/` asset paths.
 *
 * @param {URL} themeJsonUrl - URL of the calling theme's theme.json
 * @returns {string}
 */
export function resolveThemeName(themeJsonUrl) {
  const configured = process.env.VANBLOG_THEME_NAME;
  if (configured) return configured;

  try {
    const themeJson = JSON.parse(readFileSync(themeJsonUrl, 'utf8'));
    if (!themeJson || typeof themeJson.name !== 'string' || !themeJson.name) {
      throw new Error('theme.json missing "name" field');
    }
    return themeJson.name;
  } catch (err) {
    console.error(`Failed to read theme name from ${themeJsonUrl.pathname}:`, err.message);
    process.exit(1);
  }
}

/**
 * Base Astro config shared by every theme. Theme-specific pieces (source
 * directories, builtin pack page layout) are passed in as parameters.
 *
 * @param {object} opts
 * @param {string} opts.themeName
 * @param {string} opts.themeSrcDir
 * @param {string} opts.mainAppSrcDir
 * @param {string} opts.themePackPage
 * @param {import('astro').AstroIntegration[]} [opts.extraIntegrations] - Theme-owned
 *   Astro integrations appended after the shared ones (e.g. `react()` from
 *   `@astrojs/react` for themes that mount React islands).
 * @returns {import('astro').AstroUserConfig}
 */
export function sharedAstroConfig({ themeName, themeSrcDir, mainAppSrcDir, themePackPage, extraIntegrations = [] }) {
  return defineConfig({
    output: 'server',
    // Page URLs are ROOT-relative (/timeline, /post/x) — the natural shape on
    // a single-theme production host. Theme build assets stay theme-scoped via
    // assetsPrefix (/themes/<name>/_astro/*), which Caddy serves from the
    // immutable file_server tier; the theme host strips the /themes/<name>/
    // prefix before dispatch so the SAME Astro routes serve both the root
    // space and the legacy prefix space. Client code that must reach the
    // theme's OWN SSR endpoints (/api/unlock) uses __VANBLOG_THEME_PREFIX__
    // because bare /api/* is reverse-proxied to PocketBase by Caddy.
    //
    // import.meta.env.BASE_URL is therefore "/" and withBase() is a no-op for
    // page links (it stays as the single choke point for /admin, /api/*).
    build: {
      assetsPrefix: `/themes/${themeName}/`,
    },
    adapter: node({ mode: 'standalone' }),
    // Each theme runs as its own SSR instance so the in-memory cache is not
    // shared across themes. For production, consider a reverse-proxy cache (e.g.
    // Nginx, Caddy) or CDN rules instead.
    cache: {
      provider: memoryCache(),
    },
    routeRules: {
      // 规范文章路由是 /post/[id](base/dreamcat 为 /post/[pathname],同段位同匹配)。
      // 旧键 /posts/[id] 指到的是 301 兼容桩,规范文章页从未被缓存(自查修复)。
      '/post/[id]': { maxAge: 300, swr: 60, tags: ['posts'] },
      '/': { maxAge: 300, swr: 60, tags: ['posts', 'home'] },
      '/archive': { maxAge: 600, swr: 120, tags: ['posts'] },
    },
    // Astro 7 的默认值改成 'jsx'(按 JSX 规则吃掉行内元素之间的空白),保持 6 的输出。
    compressHTML: true,
    server: {
      host: process.env.THEME_HOST || '127.0.0.1',
      port: Number(process.env.THEME_PORT) || 4321,
    },
    vite: {
      plugins: [tailwindcss()],
      define: {
        // Theme-scoped prefix for URLs that must reach THIS theme's own SSR
        // endpoints through Caddy's /themes/<name>/* route (bare /api/* goes
        // to PocketBase). Declared in themes/*/src/env.d.ts.
        __VANBLOG_THEME_PREFIX__: JSON.stringify(`/themes/${themeName}`),
      },
      // Dev-only: mirror the production Caddy topology by proxying same-origin
      // /api/* (search, visits, palette.css, pack endpoints) to PocketBase.
      // The theme's client code always fetches /api/* relative to its origin.
      server: {
        proxy: {
          // 平台 PB 端点前缀(搜索/统计/调色盘/pack);Astro 自有路由(如
          // themes/*/src/pages/api/unlock.ts)不代理,仍由 Astro 处理。
          '/api/vanblog': {
            target: process.env.PB_URL || 'http://127.0.0.1:8090',
            changeOrigin: true,
          },
          // pack 配置的匿名读取(companion 启动时按加载源拉取 live2d_config)
          '/api/collections/live2d_config': {
            target: process.env.PB_URL || 'http://127.0.0.1:8090',
            changeOrigin: true,
          },
          '/api/palette.css': {
            target: process.env.PB_URL || 'http://127.0.0.1:8090',
            changeOrigin: true,
          },
          '/api/palettes': {
            target: process.env.PB_URL || 'http://127.0.0.1:8090',
            changeOrigin: true,
          },
          '/api/packs': {
            target: process.env.PB_URL || 'http://127.0.0.1:8090',
            changeOrigin: true,
          },
        },
      },
      ssr: {
        // zod / pocketbase 是 SDK 的运行时依赖,随 SDK 源码一起内联。只内联 SDK 的话,
        // 产物里留着对它们的裸导入,运行时只能沿目录向上找到根 node_modules 里被提升的
        // 那份——树里有 zod 3 和 4 两份,提升到 3 时 BaseLayout 会抛 z.iso 未定义。
        noExternal: ['@vanblog/sdk', 'zod', 'pocketbase'],
      },
      worker: {
        format: 'es',
      },
      optimizeDeps: {
        exclude: ['@jsquash/avif', '@jsquash/jpeg', '@jsquash/png', '@jsquash/webp'],
        include: ['mermaid'],
      },
      build: {
        // flowchart-elk (a mermaid renderer, ~1.4MB) legitimately exceeds the
        // default warning threshold; it is lazy-loaded only for ```flowchart
        // blocks. The old editor-vendor grouping (bytemd/katex/markdown-it)
        // is gone — those deps moved to the standalone admin app.
        chunkSizeWarningLimit: 1500,
      },
    },
    integrations: [
      mdx(),
      // themeName: dev server strips the /themes/<name>/ mount prefix (prod
      // equivalent lives in app/src/theme-host/core.mjs).
      themes({ themeSrcDir, mainAppSrcDir, themeName }),
      packs({ themePage: themePackPage }),
      ...extraIntegrations,
    ],
  });
}
