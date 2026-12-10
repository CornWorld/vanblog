// sanitizeHtml 的对抗样例。输入是作者在文章里能写的原始 HTML(平台 Markdown
// 管线原样放行),断言的是「消毒后注入 set:html 时没有可执行形态」。
//
// 分两组:
//   - 「已拦截」:现在的正则黑名单确实处理了的写法,回归保护。
//   - 「已知缺口」:实测能绕过的写法,用 test.todo 登记(不门禁)。黑名单靠枚举
//     写法,这类缺口只会越列越长;要收口得换成解析器 + 白名单,见 TODO.md。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sanitizeHtml } from './sanitizeHtml.ts';

/** 消毒结果里不应再出现的东西:可执行元素、事件属性、脚本协议。 */
function assertInert(out: string, label: string) {
  assert.ok(!/<\s*(script|object|embed|base|link|meta)\b/i.test(out), `${label}: 可执行元素残留 → ${out}`);
  assert.ok(!/\son[a-z]+\s*=/i.test(out), `${label}: 事件属性残留 → ${out}`);
  assert.ok(!/(href|src|action)\s*=\s*["']?\s*(javascript|vbscript)\s*:/i.test(out), `${label}: 脚本协议残留 → ${out}`);
  assert.ok(!/data\s*:\s*text\s*\/\s*html/i.test(out), `${label}: data:text/html 残留 → ${out}`);
  assert.ok(!/srcdoc\s*=/i.test(out), `${label}: srcdoc 残留 → ${out}`);
}

test('已拦截:可执行元素连同内容一起移除', () => {
  for (const html of [
    '<script>alert(1)</script>',
    '<script src="https://evil.example/x.js"></script>',
    '<SCRIPT>alert(1)</SCRIPT>',
    '<script>alert(1)', // 未闭合
    '<object data="https://evil.example/x"></object>',
    '<embed src="https://evil.example/x">',
    '<base href="https://evil.example/">',
    '<link rel="stylesheet" href="https://evil.example/x.css">',
    '<meta http-equiv="refresh" content="0;url=https://evil.example/">',
  ]) {
    const out = sanitizeHtml(`<p>before</p>${html}<p>after</p>`);
    assertInert(out, html);
    assert.match(out, /<p>before<\/p>/);
    assert.match(out, /<p>after<\/p>/);
  }
});

test('已拦截:事件属性(大小写、等号两侧空白、换行都算)', () => {
  for (const html of [
    '<img src=x onerror=alert(1)>',
    '<img src=x ONERROR="alert(1)">',
    '<img src=x onerror = "alert(1)">',
    '<img src=x onerror\n=\nalert(1)>',
    '<img src=x onerror=alert(1)//>',
    '<svg onload=alert(1)>',
    '<body onload=alert(1)>',
    '<video><source onerror="alert(1)"></video>',
    '<details open ontoggle=alert(1)>',
    '<div onclick=alert(1) onmouseover="alert(2)" class="keep-me">x</div>',
  ]) {
    const out = sanitizeHtml(html);
    assertInert(out, html);
  }
  // 只删事件属性,其余属性与内容保留。
  assert.equal(sanitizeHtml('<a href="/ok" onclick="alert(1)" class="x">t</a>'), '<a href="/ok" class="x">t</a>');
});

test('已拦截:带引号的脚本协议与 data:text/html', () => {
  for (const html of [
    '<a href="javascript:alert(1)">x</a>',
    '<a href="JaVaScRiPt:alert(1)">x</a>',
    '<a href="  javascript:alert(1)">x</a>',
    '<a href = \'javascript:alert(1)\'>x</a>',
    '<a href="vbscript:msgbox(1)">x</a>',
    '<iframe src="data:text/html,<script>alert(1)</script>"></iframe>',
    '<form action="javascript:alert(1)"><input type="submit"></form>',
    '<math><a xlink:href="javascript:alert(1)">x</a></math>',
  ]) {
    assertInert(sanitizeHtml(html), html);
  }
  // 协议被替换成 #,元素本身和文字保留。
  assert.equal(sanitizeHtml('<a href="javascript:alert(1)">x</a>'), '<a href="#">x</a>');
});

test('已拦截:iframe 的 srcdoc', () => {
  assertInert(sanitizeHtml('<iframe srcdoc="<script>alert(1)</script>"></iframe>'), 'srcdoc');
});

test('保留:正常的视频嵌入、站内链接、代码块与公式标记', () => {
  const keep = [
    '<iframe src="//player.bilibili.com/player.html?bvid=BV1x" width="640" height="360" allowfullscreen frameborder="0"></iframe>',
    '<a href="https://example.com/a?b=1&c=2" target="_blank" rel="noopener">x</a>',
    '<a href="/posts/abc">站内</a>',
    '<a href="mailto:a@example.com">mail</a>',
    '<img src="/api/files/posts/abc/img.png" alt="x" loading="lazy">',
    '<div class="code-block-wrapper relative"><pre><code class="language-ts">const a = 1;</code></pre></div>',
    '<span class="katex"><span class="katex-html" aria-hidden="true"><span style="height:0.6833em;">x</span></span></span>',
  ];
  for (const html of keep) assert.equal(sanitizeHtml(html), html, html);
});

// ── 已知缺口:下面这些写法实测能绕过,先登记,不门禁 ──
// 判定方法:浏览器解析消毒后的字符串时,会不会得到可执行的属性或 URL。
test.todo('缺口:斜杠当属性分隔符 —— <svg/onload=alert(1)>、<img/src=x/onerror=alert(1)>(事件属性正则要求前面有空白)');
test.todo('缺口:协议名里夹 Tab/换行(浏览器会忽略)—— <a href="java\tscript:alert(1)">');
test.todo('缺口:不带引号的属性值 —— <a href=javascript:alert(1)>、<form action=javascript:alert(1)>(协议正则只认带引号的)');
test.todo('缺口:HTML 实体编码的协议 —— <a href="javascript&colon;alert(1)">、href="&#106;avascript:alert(1)"、href="javascript&#58;alert(1)"');
test.todo('缺口:data:text/html 的值里带 "<" 时协议正则不匹配 —— <iframe src="data:text/html,<b>x</b>"></iframe>、<a href="data:text/html,<b>x</b>">x</a>');
test.todo('缺口:<style> 原样保留,可写 @import 外域 CSS(不能执行脚本,但能做 CSS 侧的数据外带)');
