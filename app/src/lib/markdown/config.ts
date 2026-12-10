import type { AstroMarkdownOptions } from "@astrojs/internal-helpers/markdown";
import { rehypeHeadingIds } from "@astrojs/markdown-remark";
import remarkDirective from "remark-directive";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { remarkContainer, remarkContainerTitleSpace } from "./plugins/remark-container";
import { remarkBareDirective } from "./plugins/remark-bare-directive";
import { rehypeEnhance } from "./plugins/rehype-enhance";
import { rehypeCodeBlock } from "./plugins/rehype-code-block";
import { userRemarkPlugins, userRehypePlugins } from "./user-plugins";

/**
 * 内置的 rehype 插件,按执行顺序。
 * 标题 id(Astro 的 slug)要先落位:Astro 自己那一遍排在用户插件之后,到那时
 * rehypeEnhance 已经跑完,拿不到锚点。Astro 那一遍照常保留。
 */
export const builtinRehypePlugins = [rehypeKatex, earlyHeadingIds, rehypeEnhance, rehypeCodeBlock];

/**
 * Astro 的 rehypeHeadingIds 本体,换一个函数身份。
 * unified 按插件身份去重:直接挂 rehypeHeadingIds 的话,Astro 自己那一遍会被并进这一处。
 */
function earlyHeadingIds() {
  return rehypeHeadingIds();
}

export const sharedMarkdownConfig: AstroMarkdownOptions = {
  syntaxHighlight: { type: "shiki", excludeLangs: ["mermaid"] },
  shikiConfig: {
    themes: { light: "github-light", dark: "github-dark" },
  },
  remarkPlugins: [
    remarkContainerTitleSpace,
    remarkDirective,
    remarkMath,
    remarkContainer,
    remarkBareDirective,
    ...userRemarkPlugins,
  ],
  rehypePlugins: [...builtinRehypePlugins, ...userRehypePlugins],
};
