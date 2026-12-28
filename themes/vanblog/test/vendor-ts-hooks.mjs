// node --test 用的解析钩子:给 vendor 的 TS 逻辑文件补扩展名。
//
// vendor/pagenav 这类文件逐字拷自上游,相对 import 不带扩展名(bundler 语义);
// Node 的 ESM 解析要求写全,直接跑会 ERR_MODULE_NOT_FOUND。在这里补,而不是
// 改 vendor 文件——改了就不是逐字,同步策略会从 direct 退成 replay。
// 用法见 package.json 的 test 脚本:node --import ./test/vendor-ts-hooks.mjs --test …
import { registerHooks } from 'node:module';

const RELATIVE_BARE = /^\.{1,2}\//;
const HAS_EXT = /\.[a-z]+$/i;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const fromTs = context.parentURL ? /\.(ts|tsx)$/.test(context.parentURL) : false;
    if (fromTs && RELATIVE_BARE.test(specifier) && !HAS_EXT.test(specifier)) {
      for (const candidate of [`${specifier}.ts`, `${specifier}/index.ts`]) {
        try {
          return nextResolve(candidate, context);
        } catch {
          // 没有匹配就试下一个候选或交给默认解析器。
        }
      }
    }
    return nextResolve(specifier, context);
  },
});
