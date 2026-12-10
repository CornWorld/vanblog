// docs/.site — Vanblog 用户文档站(Astro Starlight)。
// 内容由 setup.sh(prebuild 自动跑)从上级 docs/ 镜像到 src/content/docs/
//(SSOT:docs/ 是唯一来源,镜像是构建产物);sidebar 只列用户层,
// internal/、developer/ 可被正文链接路由到但不进导航。
import { defineConfig } from 'astro/config';
// Starlight 渲染 .md 用的 remark/rehype 管线:Astro 7 默认换成了 Sätteri,
// 下面的 rehype-md-links 是 hast 插件,所以显式选回 unified()。
import { unified } from '@astrojs/markdown-remark';
import starlight from '@astrojs/starlight';
import rehypeMdLinks from './rehype-md-links.mjs';
import { readFileSync } from 'node:fs';

// shiki 没有 caddyfile 语法,注册同目录的最小 TextMate 语法(注释/占位符/
// 字符串/行首指令/站点地址/端口/大括号),否则 ```caddyfile 块整块无高亮。
const caddyfileGrammar = JSON.parse(
  readFileSync(new URL('./caddyfile.tmLanguage.json', import.meta.url), 'utf8'),
);

export default defineConfig({
  site: 'https://docs.vanblog.corn.im',
  trailingSlash: 'always',
  markdown: {
    processor: unified({ rehypePlugins: [rehypeMdLinks] }),
  },
  integrations: [
    starlight({
      title: 'Vanblog',
      description: '基于 PocketBase + Astro 的个人博客系统 —— 开箱即用、高性能、数据自我控制',
      defaultLocale: 'zh',
      expressiveCode: { shiki: { langs: [caddyfileGrammar] } },
      disable404Route: true,
      sidebar: [
        {
          label: '上手',
          items: [
            { label: '文档首页', link: '/' },
            { label: '快速开始', link: '/guide/quickstart/' },
            { label: '功能使用', link: '/guide/features/' },
            { label: 'FAQ', link: '/faq/' },
          ],
        },
        {
          label: '部署与运维',
          items: [
            { label: '部署', link: '/reference/deployment/' },
            { label: '配置参考', link: '/reference/configuration/' },
            { label: '备份 / 恢复 / 迁移', link: '/reference/backup/' },
            { label: '备份与升级', link: '/guide/backup-upgrade/' },
            { label: '反代与安全', link: '/guide/reverse-proxy/' },
          ],
        },
        {
          label: '扩展',
          items: [
            { label: '主题参考', link: '/reference/themes/' },
            { label: 'Pack 参考', link: '/reference/packs/' },
            { label: 'Pack 使用', link: '/guide/packs/' },
            { label: 'Artalk 评论集成', link: '/guide/comments-artalk/' },
          ],
        },
        {
          label: '参考',
          items: [
            { label: '架构参考', link: '/reference/architecture/' },
            { label: 'API', link: '/reference/api/' },
          ],
        },
      ],
    }),
  ],
});
