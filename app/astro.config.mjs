import { defineConfig, memoryCache } from 'astro/config';
import node from '@astrojs/node';
import mdx from '@astrojs/mdx';
import tailwindcss from '@tailwindcss/vite';
import packs from './integrations/packs/index.mjs';

export default defineConfig({
  output: 'server',
  adapter: node({
    mode: 'standalone',
  }),
  // Admin is a control plane: pages opt out of caching via Astro.cache.set(false)
  // in AdminLayout.astro. No routeRules here — the public-page cache rules moved
  // to the themes' shared-config (admin no longer compiles public pages).
  cache: {
    provider: memoryCache(),
  },
  // Astro 7 的默认值改成 'jsx'(按 JSX 规则吃掉行内元素之间的空白),保持 6 的输出。
  compressHTML: true,
  server: {
    host: '127.0.0.1',
    port: 4321,
  },
  vite: {
    plugins: [tailwindcss()],
    // 宿主机裸跑 `PB_URL=... pnpm dev` 时没有 Caddy，浏览器端 pb client
    // (same-origin "/api") 无法直达 PocketBase —— 这里按前缀代理补齐。
    // 仅在显式设置 PB_URL 时启用；容器/生产路径不受影响。astro 自己的
    // /api/revalidate 不在代理前缀内。
    server: process.env.PB_URL
      ? {
          proxy: ['/api/collections', '/api/files', '/api/vanblog', '/api/health', '/api/palette.css', '/api/themes', '/api/palettes', '/api/feed.xml', '/api/atom.xml'].reduce(
            (acc, prefix) => {
              acc[prefix] = { target: process.env.PB_URL, changeOrigin: true };
              return acc;
            },
            {},
          ),
        }
      : undefined,
    ssr: {
      // zod / pocketbase 是 SDK 的运行时依赖,随 SDK 源码一起内联(原因见
      // themes/shared-config.mjs 的同一段)。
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
      // The two chunks that cross 1MB are both already correctly isolated:
      //   - flowchart-elk-definition (~1.4MB): only fetched when a post
      //     contains a ```flowchart block; mermaid lazy-loads each diagram
      //     renderer on demand.
      //   - editor-vendor (~1.1MB): bytemd + katex + markdown-it, loaded
      //     only on /admin/edit. Splitting further would just add round-trips
      //     on first paint of the editor without shrinking total bytes.
      // Bump the limit so the build stops warning about chunks that are
      // already on the right side of a route-level code split.
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          manualChunks(id) {
            // Group bytemd + plugins + katex + markdown-it into one
            // editor-vendor chunk. Mermaid + flowchart-elk + cytoscape +
            // the dozen diagram renderers are left to rollup's default
            // splitting — each diagram renderer already lands on its own
            // lazy chunk, which is what we want (a 1.4MB flowchart-elk chunk
            // only loads when a post actually contains a flowchart).
            if (id.includes('node_modules/bytemd') ||
                id.includes('node_modules/@bytemd') ||
                id.includes('node_modules/katex') ||
                id.includes('node_modules/markdown-it')) {
              return 'editor-vendor';
            }
          },
        },
      },
    },
  },
  integrations: [mdx(), packs()],
});
