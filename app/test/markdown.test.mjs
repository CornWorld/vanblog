// 平台 Markdown 管线(app/src/lib/markdown)的行为测试。
// 这里测的是所有主题拿到的同一份输出:vanblog 主题不再在渲染后的 HTML 上补这些东西,
// base 主题和后台编辑器预览直接吃管线结果,所以口径必须在这儿钉住。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import { builtinRehypePlugins, sharedMarkdownConfig } from '../src/lib/markdown/config.ts';
import { renderMarkdown } from '../src/lib/markdown/renderer.ts';
import { rehypeEnhance } from '../src/lib/markdown/plugins/rehype-enhance.ts';
import { addClass, classList } from '../src/lib/markdown/plugins/class-names.ts';
import { splitChildrenByLines, wrapChildrenWithLineNumbers } from '../src/lib/markdown/plugins/code-block-lines.ts';
import { readCodeText } from '../src/lib/markdown/code-copy.ts';

let processor;
const render = async (md) => {
  processor ??= await createMarkdownProcessor(sharedMarkdownConfig);
  return processor.render(md);
};

const text = (value) => ({ type: 'text', value });
const el = (tagName, properties, children = []) => ({ type: 'element', tagName, properties, children });

describe('links: 新标签页属性只给外链和站内路径', () => {
  it('页内锚点、脚注引用与回跳不带 target / rel', async () => {
    const { code } = await render('[页内](#a)\n\n## a\n\n脚注[^1]。\n\n[^1]: 内容。\n');
    assert.match(code, /<a href="#a">页内<\/a>/);
    assert.match(code, /<a href="#user-content-fn-1"[^>]*aria-describedby="footnote-label">1<\/a>/);
    assert.match(code, /<a href="#user-content-fnref-1"[^>]*class="data-footnote-backref">↩<\/a>/);
    assert.doesNotMatch(code, /href="#[^"]*"[^>]*target=/);
  });

  it('外链和站内路径带 target="_blank" + rel="noopener noreferrer"', async () => {
    const { code } = await render('[外链](https://example.com) [站内](/posts/abc)\n');
    assert.match(code, /<a href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer">外链<\/a>/);
    assert.match(code, /<a href="\/posts\/abc" target="_blank" rel="noopener noreferrer">站内<\/a>/);
  });
});

describe('headings: data-id、markdown-heading、永久链接', () => {
  it('标题带 id / data-id(两者相同)、markdown-heading 类和永久链接', async () => {
    const { code } = await render('# 第一节 Hello\n');
    assert.equal(
      code.trim(),
      '<h1 id="第一节-hello" data-id="第一节-hello" class="markdown-heading">第一节 Hello' +
        '<a class="heading-permalink" href="#%E7%AC%AC%E4%B8%80%E8%8A%82-hello" title="第一节 Hello">#</a></h1>',
    );
  });

  it('同名的标题 id 不撞车,永久链接各指各的', async () => {
    const { code } = await render('### 重复\n\n### 重复\n');
    assert.match(code, /<h3 id="重复" data-id="重复"[^>]*>重复<a class="heading-permalink" href="#%E9%87%8D%E5%A4%8D"/);
    assert.match(code, /<h3 id="重复-1" data-id="重复-1"[^>]*>重复<a class="heading-permalink" href="#%E9%87%8D%E5%A4%8D-1"/);
  });

  it('以行内代码开头的标题同样有 data-id 和永久链接', async () => {
    const { code } = await render('## `pnpm` 安装\n');
    assert.match(code, /<h2 id="pnpm-[^"]*" data-id="pnpm-[^"]*" class="markdown-heading"><code class="code-inline">pnpm<\/code> 安装<a class="heading-permalink" [^>]*title="pnpm 安装">#<\/a><\/h2>/);
  });

  it('带公式的标题:永久链接的 title 只有可见文字,不混 MathML 里的 TeX 原文', async () => {
    const { code } = await render('## 公式 $E=mc^2$\n');
    const title = /<a class="heading-permalink"[^>]*title="([^"]*)"/.exec(code)?.[1];
    assert.ok(title, '缺少永久链接');
    assert.doesNotMatch(title, /mc\^2/);
    assert.match(title, /E=mc/);
  });

  it('脚注列表的隐藏标题整段不动:不进目录标记,不加永久链接', async () => {
    const { code } = await render('引用[^1]。\n\n[^1]: 内容。\n');
    assert.match(code, /<h2 class="sr-only" id="footnote-label">Footnotes<\/h2>/);
  });

  it('Astro 自己那一遍还在:管线之后由插件新增的标题照样拿到 id', async () => {
    const addHeading = () => (tree) => {
      tree.children.push({ type: 'element', tagName: 'h2', properties: {}, children: [{ type: 'text', value: '插件加的' }] });
    };
    const lateOptions = { ...sharedMarkdownConfig, rehypePlugins: [...builtinRehypePlugins, addHeading] };
    const late = await createMarkdownProcessor(lateOptions);
    const { code, metadata } = await late.render('# 原有\n');
    assert.match(code, /<h2 id="插件加的">插件加的<\/h2>/);
    assert.equal(metadata.headings.at(-1).slug, '插件加的');
  });

  it('公开的 metadata.headings 里,标题文字末尾不带永久链接的 #', async () => {
    const { metadata } = await renderMarkdown('# C#\n\n## 第二节\n');
    assert.deepEqual(metadata.headings, [
      { depth: 1, slug: 'c', text: 'C#' },
      { depth: 2, slug: '第二节', text: '第二节' },
    ]);
  });
});

describe('rehypeEnhance 单元', () => {
  const run = (tree, options) => rehypeEnhance(options)(tree);

  it('标题原有的类保留,markdown-heading 追加在后(数组和字符串两种写法)', () => {
    const withArray = el('h2', { id: 'a', className: ['x'] }, [text('A')]);
    run({ type: 'root', children: [withArray] });
    assert.deepEqual(classList(withArray), ['x', 'markdown-heading']);
    assert.equal(withArray.properties.dataId, 'a');

    const withString = el('h2', { id: 'b', class: 'y z' }, [text('B')]);
    run({ type: 'root', children: [withString] });
    assert.equal(withString.properties.class, 'y z markdown-heading');
  });

  it('没有 id 的标题(后台编辑器预览里就没有)原样不动', () => {
    const heading = el('h2', {}, [text('T')]);
    run({ type: 'root', children: [heading] });
    assert.deepEqual(heading, el('h2', {}, [text('T')]));
  });

  it('permalink: false 时只补 data-id 和类', () => {
    const heading = el('h2', { id: 'a' }, [text('T')]);
    run({ type: 'root', children: [heading] }, { permalink: false });
    assert.equal(heading.children.length, 1);
    assert.equal(heading.properties.dataId, 'a');
    assert.ok(classList(heading).includes('markdown-heading'));
  });

  it('跑两遍不会出现两个永久链接', () => {
    const tree = { type: 'root', children: [el('h2', { id: 'a' }, [text('T')])] };
    run(tree);
    run(tree);
    assert.equal(tree.children[0].children.filter((c) => c.type === 'element').length, 1);
  });

  it('addClass 对已有的类不重复加', () => {
    const node = el('code', { class: 'code-inline' });
    addClass(node, 'code-inline');
    assert.equal(node.properties.class, 'code-inline');
  });
});

describe('code blocks: 外壳、工具条、行标记', () => {
  const SAMPLE = '```ts\nconst a = 1;\n\nconst s = "x";\n```\n';

  it('外壳形态是主题们认下的约定:pre.code-block-wrapper > [div.code-header, code]', async () => {
    const { code } = await render(SAMPLE);
    assert.match(
      code,
      /^<pre class="code-block-wrapper"[^>]*data-language="ts"><div class="code-header"[^>]*>.*?<\/div><code>/,
    );
    assert.match(code, /<\/code><\/pre>$/);
    // 类名整体就是 code-block-wrapper:按旧形态写的主题靠 `<pre class="code-block-wrapper"` 原样匹配
    assert.doesNotMatch(code, /class="code-block-wrapper [^"]*"/);
    assert.doesNotMatch(code, /astro-code/);
  });

  it('复制按钮是真 button,带 type 和读屏名称', async () => {
    const { code } = await render(SAMPLE);
    assert.match(
      code,
      /<button type="button" class="code-copy-btn" aria-label="复制代码" title="复制代码"[^>]*>复制<\/button>/,
    );
  });

  it('语言标签取自 pre 的 data-language;没写语言的块不显示标签', async () => {
    const tagged = await render(SAMPLE);
    assert.match(tagged.code, /<span class="code-lang">ts<\/span>/);
    const plain = await render('```\nplain\n```\n');
    assert.match(plain.code, /<span class="code-lang"><\/span>/);
  });

  it('每行一层 .code-line[data-line] > .code-line-content;行间换行保留;行号不是文本', async () => {
    const { code } = await render(SAMPLE);
    const body = /<code>([\s\S]*)<\/code>/.exec(code)[1];
    const lines = [...body.matchAll(/<span class="code-line" data-line="(\d+)"><span class="code-line-content">([\s\S]*?)<\/span><\/span>/g)];
    assert.deepEqual(
      lines.map((m) => [m[1], m[2].replace(/<[^>]+>/g, '')]),
      [['1', 'const a = 1;'], ['2', ''], ['3', 'const s = "x";']],
    );
    // 行与行之间就是一个换行文本节点:没有行号样式的场合,代码照常成行
    const parts = body.split('<span class="code-line" data-line="');
    assert.equal(parts[0], '');
    parts.slice(1).forEach((part, i) => {
      const last = i === parts.length - 2;
      assert.ok(part.endsWith(last ? '</span></span>' : '</span></span>\n'), JSON.stringify(part.slice(-40)));
      assert.equal(part.includes('\n'), !last);
    });
    assert.doesNotMatch(code, /code-line-number|\d+<\/span><span class="code-line-content"/);
  });

  it('按旧外壳形态写的主题还认得出代码块,取到的正文不带行号', async () => {
    // 第三方主题 DreamCat 的 dreamcatDom() 用这条正则把管线的外壳换成自己的,
    // 复制按钮的回调取 `pre code` 的 textContent。外壳形态和行标记一变,它就断。
    const { code } = await render(SAMPLE);
    const blocks = [...code.matchAll(/<pre class="code-block-wrapper"([^>]*)\sdata-language="([^"]*)"[^>]*>(?:<div class="code-header"[\s\S]*?<\/div>)?([\s\S]*?)<\/pre>/g)];
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0][2], 'ts');
    assert.equal(blocks[0][3].replace(/<[^>]+>/g, ''), 'const a = 1;\n\nconst s = "x";');
  });

  it('mermaid 块不加外壳、不加行标记', async () => {
    const { code } = await render('```mermaid\ngraph TD; A-->B;\n```\n');
    assert.equal(code.trim(), '<pre><code class="language-mermaid">graph TD; A-->B;\n</code></pre>');
  });

  it('行内代码带 code-inline 类,代码块里的 code 不带', async () => {
    const { code } = await render('用 `x` 声明。\n\n```js\nlet x;\n```\n');
    assert.match(code, /<p>用 <code class="code-inline">x<\/code> 声明。<\/p>/);
    assert.equal(code.match(/<code>/g)?.length, 1);
  });

  it('汇编代码块（asm / mipsasm / riscv）由 Shiki 着色，未内置方言（armasm）优雅降级不抛错', async () => {
    for (const [lang, snippet] of [
      ['asm', 'mov eax, 1\nret'],
      ['mipsasm', 'addi $t0, $zero, 1'],
      ['riscv', 'addi x1, x0, 1'],
    ]) {
      const { code } = await render(`\`\`\`${lang}\n${snippet}\n\`\`\`\n`);
      assert.match(code, new RegExp(`data-language="${lang}"`));
      assert.match(code, /style="color:#[0-9a-fA-F]{3,8};--shiki-dark:#[0-9a-fA-F]{3,8}"/, `${lang} should receive Shiki dual-theme token colors`);
    }
    const fallback = await render('```armasm\nMOV R0, #1\n```\n');
    assert.match(fallback.code, /MOV R0, #1/);
  });
});

describe('行拆分与取码', () => {
  const lines = (children) => splitChildrenByLines(children).map((line) => JSON.stringify(line));

  it('文本里的换行开新行,空行保留,末尾的空行去掉', () => {
    assert.deepEqual(lines([text('a\n\nb\n')]), ['[{"type":"text","value":"a"}]', '[]', '[{"type":"text","value":"b"}]']);
  });

  it('跨行的元素按行克隆成多份', () => {
    const span = el('span', { class: 'tok' }, [text('x\ny')]);
    assert.deepEqual(lines([text('a'), span, text('b')]), [
      '[{"type":"text","value":"a"},{"type":"element","tagName":"span","properties":{"class":"tok"},"children":[{"type":"text","value":"x"}]}]',
      '[{"type":"element","tagName":"span","properties":{"class":"tok"},"children":[{"type":"text","value":"y"}]},{"type":"text","value":"b"}]',
    ]);
  });

  it('不含换行的元素只保留一份', () => {
    const line = el('span', { class: 'line' }, [el('span', { style: 'color:red' }, [text('const')]), text(' a')]);
    const out = splitChildrenByLines([line]);
    assert.equal(out.length, 1);
    assert.equal(out[0].length, 1);
  });

  it('复制取的就是 code 的文字:行号不在文本里,不用另外处理', () => {
    const code = { textContent: 'const a = 1;\n\nconst s = "x";' };
    const btn = { closest: (selector) => (selector === '.code-block-wrapper' ? { querySelector: () => code } : null) };
    assert.equal(readCodeText(btn), 'const a = 1;\n\nconst s = "x";');
    assert.equal(readCodeText({ closest: () => null }), '');
  });

  it('行标记包好后,去掉标签就是原文', () => {
    const src = [el('span', { class: 'line' }, [text('a')]), text('\n'), el('span', { class: 'line' }, [text('b')])];
    const out = wrapChildrenWithLineNumbers(src);
    assert.deepEqual(
      out.map((n) => (n.type === 'text' ? n.value : `${n.properties.dataLine}:${n.children[0].children[0].children[0].value}`)),
      ['1:a', '\n', '2:b'],
    );
  });

  it('CORN-17 #129: 嵌套高亮节点结尾的换行不会被提前吞掉导致与后续兄弟节点并成一行', () => {
    const src = [el('span', { class: 'tok' }, [text('a\n')]), text('b')];
    const out = splitChildrenByLines(src);
    assert.equal(out.length, 2);
    assert.deepEqual(lines(src), [
      '[{"type":"element","tagName":"span","properties":{"class":"tok"},"children":[{"type":"text","value":"a"}]}]',
      '[{"type":"text","value":"b"}]',
    ]);
  });
});

describe('containers: 标题段落带类型类', () => {
  it('类型类跟在 custom-container-title 后面', async () => {
    const { code } = await render(':::tip\n内容\n:::\n');
    assert.match(code, /<div class="custom-container tip"><p class="custom-container-title tip">提示<\/p>/);
  });

  it('自己写标题时类型类不变', async () => {
    const { code } = await render(':::warning{title="注意事项"}\n内容\n:::\n');
    assert.match(code, /<p class="custom-container-title warning">注意事项<\/p>/);
  });
});

describe('bare directives: 只有名字的行内/叶子指令按原文输出', () => {
  it('ASCII 冒号后面跟中文、数字:冒号和词都还在', async () => {
    const { code } = await render('注意:这是正文,后面还有一句。\n\n时间 12:30 出发,比例是 3:1。\n');
    assert.equal(code.trim(), '<p>注意:这是正文,后面还有一句。</p>\n<p>时间 12:30 出发,比例是 3:1。</p>');
  });

  it('列表项、引用块、标题、行内代码旁边同样', async () => {
    const { code } = await render('- 第一步:安装\n\n> 引用:原样输出。\n\n## 注意:这是标题\n\n键是 `k`,值是:v\n');
    assert.match(code, /<li>第一步:安装<\/li>/);
    assert.match(code, /<blockquote>\n<p>引用:原样输出。<\/p>\n<\/blockquote>/);
    assert.match(
      code,
      /<h2 id="[^"]*" data-id="[^"]*" class="markdown-heading">注意:这是标题<a class="heading-permalink" [^>]*title="注意:这是标题">#<\/a><\/h2>/,
    );
    assert.equal(code.trim().endsWith('<p>键是 <code class="code-inline">k</code>,值是:v</p>'), true);
  });

  it('ASCII 字母开头的词也不再丢(remark-directive 3.x 时就会丢)', async () => {
    const { code } = await render('abc:def,键 key:value。\n');
    assert.equal(code.trim(), '<p>abc:def,键 key:value。</p>');
  });

  it('gemoji 短代码、行尾冒号、链接里的冒号不受影响', async () => {
    const { code } = await render('开心 :smile: 一下。下面列三点:\n\n[例子](https://example.com/a)\n');
    assert.equal(
      code.trim(),
      '<p>开心 :smile: 一下。下面列三点:</p>\n<p><a href="https://example.com/a" target="_blank" rel="noopener noreferrer">例子</a></p>',
    );
  });

  it('只有名字的叶子指令(::名字)按原文输出,列表项和引用块里也一样', async () => {
    const { code } = await render('前文。\n\n::备注\n\n后文。\n\n- ::备注\n\n> ::备注\n');
    assert.equal(code.trim(), '<p>前文。</p>\n<p>::备注</p>\n<p>后文。</p>\n<ul>\n<li>::备注</li>\n</ul>\n<blockquote>\n<p>::备注</p>\n</blockquote>');
  });

  it('带内容的 ASCII 行内指令渲染为行内 <span>,属性映射,不断段', async () => {
    const { code } = await render(':::tip{title="自定义标题"}\n提示内容。\n:::\n\n前文 :abbr[HTML]{title="HyperText"} 后文。\n');
    assert.match(code, /<div class="custom-container tip"><p class="custom-container-title tip">自定义标题<\/p><p>提示内容。<\/p><\/div>/);
    assert.match(code, /<p>前文 <span title="HyperText">HTML<\/span> 后文。<\/p>/);
    assert.doesNotMatch(code, /<div>HTML<\/div>/);
  });

  it('容器空格标题写法 :::tip 标题 与 {title=} 等价,代码围栏内不展开', async () => {
    const { code } = await render(':::warning 自定义标题\n内容。\n:::\n\n```\n:::tip 代码里不动\n```\n');
    assert.match(code, /<p class="custom-container-title warning">自定义标题<\/p><p>内容。<\/p>/);
    assert.match(code, /:::tip 代码里不动/);
  });

  it('冒号后中文词紧跟脚注/链接:整段按原文,不吞内容、不拆链接', async () => {
    const fn = await render('结论:见[^2]的推论。\n\n[^2]: 脚注正文。\n');
    assert.match(fn.code, /结论:见\[\^2\]的推论。/);
    assert.doesNotMatch(fn.code, /<div>\^2<\/div>/);
    const link = await render('参考:见[这个](https://example.com/x)的结论。\n');
    assert.match(link.code, /参考:见\[这个\]\(https:\/\/example\.com\/x\)的结论。/);
  });

  it('空标签/空属性的裸指令保住 [] 与 {}', async () => {
    const { code } = await render('前文 :name[] 和 :name{} 后文。\n\n::mermaid[]\n');
    assert.match(code, /<p>前文 :name\[\] 和 :name\{\} 后文。<\/p>/);
    assert.match(code, /<p>::mermaid\[\]<\/p>/);
  });

  it('多段冒号时间与 a:b:c 原样输出', async () => {
    const { code } = await render('时间 12:30:45 出发,链路 a:b:c。\n');
    assert.equal(code.trim(), '<p>时间 12:30:45 出发,链路 a:b:c。</p>');
  });
});
