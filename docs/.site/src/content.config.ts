// Starlight 官方支持的自定义 content config 形态。
// 必须挂 docsSchema():Starlight 在 production 构建按 draft 字段过滤条目,
// 无 schema 时 frontmatter 没有 draft 默认值,全部页面会被静默丢弃。
// 内容由同目录 setup.sh 从上级 docs/ 用户层镜像到 src/content/docs/。
import { defineCollection } from 'astro:content';
import { docsLoader, i18nLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';

// i18n 集合必须非空:Starlight 的 translations 工具恒查 getCollection('i18n'),
// 空集合会打 "does not exist or is empty" 告警,空目录连带 loader 的
// "No files found" 告警。src/content/i18n/zh.json 是故意留空的占位
// ({} = 不覆盖任何内置 UI 字符串)。
export const collections = {
  docs: defineCollection({ loader: docsLoader(), schema: docsSchema() }),
  i18n: defineCollection({ loader: i18nLoader() }),
};
