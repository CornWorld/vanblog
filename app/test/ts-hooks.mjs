// node --test 用的解析钩子:给 src/lib 下 TS 的相对 import 补扩展名。
//
// 管线源码按打包器语义写相对 import(不带扩展名),Node 的 ESM 解析要求写全,
// 直接跑会 ERR_MODULE_NOT_FOUND。在这里补,而不是改源码——源码走 Vite/Astro,
// 不该为了测试改写法。主题侧同款:themes/vanblog/test/vendor-ts-hooks.mjs。
// 用法见 package.json:node --import ./test/ts-hooks.mjs --test test/markdown.test.mjs
import { registerHooks } from 'node:module';

const RELATIVE_BARE = /^\.{1,2}\//;
const HAS_EXT = /\.[a-z]+$/i;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const fromTs = context.parentURL ? /\.(ts|tsx)$/.test(context.parentURL) : false;
    if (fromTs && RELATIVE_BARE.test(specifier) && !HAS_EXT.test(specifier)) {
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        // 没有 .ts 就按原样交给下一个解析器(可能真是目录或 .js)。
      }
    }
    return nextResolve(specifier, context);
  },
});
