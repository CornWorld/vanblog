import react from '@astrojs/react';

import { fileURLToPath } from 'node:url';
import { resolveThemeName, sharedAstroConfig } from '../shared-config.mjs';

const themeSrcDir = fileURLToPath(new URL('./src', import.meta.url));
const mainAppSrcDir = fileURLToPath(new URL('../../app/src/', import.meta.url));
const themePackPage = fileURLToPath(new URL('./src/layouts/PackPage.astro', import.meta.url));

const themeName = resolveThemeName(new URL('./theme.json', import.meta.url));

export default sharedAstroConfig({
  themeName,
  themeSrcDir,
  mainAppSrcDir,
  themePackPage,
  extraIntegrations: [react()],
  // vanblog 主题规范文章路由是 /post/[id](/posts/[id] 是 301 兼容桩)
  postCacheRoute: '/post/[id]',
});
