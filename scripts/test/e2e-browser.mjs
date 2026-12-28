#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// e2e-browser.mjs — 真实浏览器旅程(暗色切换 / 按钮可点击性 / 解锁交互 / 编辑器)
//
// 前提: 全栈在 BASE 可达(dev-verify 或 CI 容器);系统 Chrome。
//       种子由内置调用 e2e-journey.sh 完成(E2E_KEEP_SEED=1 保留数据),
//       结尾再跑一次 journey 完成清理——journey 自身退出即清种子。
// 用法: node scripts/test/e2e-browser.mjs [BASE]
// 环境变量:
//   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD — 管理员凭据(编辑器 UI 测试);
//   E2E_SKIP_JOURNEY=1 — 跳过内置 journey 调用(已单独跑过时)。
// 已知噪音豁免:
//   live2d 看板娘(CDN 第三方包 live2d-widgets)对合成点击的指针处理
//   不设防(followPointer 读 null 抛 TypeError),相关 pageerror 记豁免;
//   widget 已 vendor 本地化(frontend.static),但模型资产(live2d_api)
//   仍走 CDN,hermetic 屏蔽下 loadLive2D 抛 null.Version——console 路径
//   同样豁免(widget 降级为无模型,工具/提示不受影响)。
// ═══════════════════════════════════════════════════════════════
import { chromium } from 'playwright';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BASE = process.argv[2] || 'http://localhost:8080';
const EMAIL = process.env.E2E_ADMIN_EMAIL || 'admin@test.com';
const PW_FILE = `/tmp/vanblog-e2e-admin-${EMAIL}${process.env.E2E_INSTANCE ? `-${process.env.E2E_INSTANCE}` : ''}.env`;
// 凭据惰性解析:全新实例的密码文件由内置 journey 的 setup 阶段写出,
// 必须在 journey 跑完后再读(脚本启动时读会拿到空值)。
const resolvePassword = () => process.env.E2E_ADMIN_PASSWORD
  ?? (existsSync(PW_FILE) ? readFileSync(PW_FILE, 'utf8').trim() : '');

let passed = 0, failed = 0;
function ok(name) { passed++; console.log(`  ✓ ${name}`); }
function bad(name, detail) { failed++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
async function assert(name, fn) {
  try { await fn(); ok(name); }
  catch (err) { bad(name, String(err?.message ?? err).split('\n')[0].slice(0, 160)); }
}

// ── 种子 ──
const runJourney = (keepSeed) => spawnSync('bash', [join(HERE, 'e2e-journey.sh'), BASE], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, E2E_ADMIN_EMAIL: EMAIL, ...(keepSeed ? { E2E_KEEP_SEED: '1' } : {}) },
});
if (process.env.E2E_SKIP_JOURNEY !== '1') {
  const r = runJourney(true);
  if (r.status !== 0) {
    console.error('e2e-journey(种子)失败:\n' + r.stdout?.toString().slice(-800));
    process.exit(2);
  }
  console.log('种子就绪(e2e-journey PASS,KEEP_SEED)\n');
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  // 钉死浅色:无头 Chrome 会继承宿主 OS 的深色模式(实测 macOS 深色下
  // prefers-color-scheme: dark),theme=auto 初始即暗色,D2/D3 的
  // light→dark 前后对比就失去基线。CI 的 ubuntu 默认 light 才碰巧绿。
  colorScheme: 'light',
});
// 屏蔽外部 CDN(live2d 从 fastly.jsdelivr.net 加载):测试保持 hermetic,
// CDN 抖动不再污染断言;装饰性组件缺席不影响行为检查。
await ctx.route(/jsdelivr\.net|unpkg\.com|cdn\./, (r) => r.abort());
const page = await ctx.newPage();
const pageErrors = []; // { path: string, msg: string }
// 已登记缺陷 H1（锁定页 React 水合竞态），由 H1 诊断位持续观测，待修复后移除豁免
const KNOWN_H1_HYDRATION_RE = /React error #41[89]|#423/;
const pageerrorFilter = (e) => {
  const s = String(e?.stack ?? e);
  if (s.includes('live2d')) return null; // 已知第三方噪音,见文件头豁免
  let path = '';
  try { path = new URL(page.url()).pathname; } catch { path = page.url(); }
  pageErrors.push({ path, msg: s.split('\n')[0].slice(0, 120) });
};
page.on('pageerror', (e) => pageerrorFilter(e));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  // 资源加载失败(CDN 抖动等)与点击行为无关,不计入页面异常
  if (/net::|Failed to load resource/.test(m.text())) return;
  // 模型资产(live2d_api)按设计走 CDN,hermetic 旅程屏蔽后 widget 内部
  // loadLive2D 必然抛 null.Version——工具/提示不受影响,属已知降级噪音
  if (/loadLive2D failed/.test(m.text())) return;
  pageerrorFilter(m.text());
});
const errorsBefore = () => pageErrors.length;

async function gotoClean(url) {
  await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForFunction(() => customElements.get('astro-island') !== undefined, { timeout: 15000 }).catch(() => {});
  // island 水合会整体替换子树——等网络静默,后续 DOM 标记才不会被 hydration 抹掉
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(500);
}

// 主题切换按钮:上游 0a467331 起是 <button aria-label="切换主题">(此前是带 onClick 的 div,
// 三个状态 svg 各带 aria-label)。三个 svg 仍常驻 DOM、对辅助技术隐藏,按钮按可访问名定位。
// 点击循环 auto→light→dark。
const THEME_BUTTON = 'button[aria-label="切换主题"]';
const themeIcon = page.locator(`${THEME_BUTTON}:visible`).first();
async function clickThemeIcon() {
  await themeIcon.click({ timeout: 5000 });
  await page.waitForTimeout(200);
}
const isDark = () => page.evaluate(() => document.documentElement.classList.contains('dark'));

// 采样暗色敏感计算样式:html 背景 + 视口顶部/底部区域首个非透明背景元素
// (排除 fixed/absolute 浮层——遮罩不算布局背景)
async function sampledStyles() {
  return page.evaluate(() => {
    const vh = innerHeight;
    const firstPainted = (zone) => {
      const el = [...document.querySelectorAll('body *')].find((n) => {
        const cs = getComputedStyle(n);
        if (cs.position === 'fixed' || cs.position === 'absolute') return false;
        const r = n.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) return false;
        if (zone === 'top' && r.top > vh * 0.25) return false;
        if (zone === 'bottom' && r.bottom < vh * 0.75) return false;
        return cs.backgroundColor !== 'rgba(0, 0, 0, 0)';
      });
      return el ? getComputedStyle(el).backgroundColor : null;
    };
    return {
      html: getComputedStyle(document.documentElement).backgroundColor,
      header: firstPainted('top'),
      footer: firstPainted('bottom'),
    };
  });
}

console.log('== 暗色模式 ==');
await gotoClean('/');
// 基线必须显式钉 light:getAutoTheme 按钟点判昼夜(hour>18||hour<8 为夜,
// 上游 seam 行为),18 点后跑套件时 auto 初始即暗色,light 样本失真,
// D2/D3 的前后对比必挂——CI 曾靠 UTC 时段碰巧绿。
await page.evaluate(() => { localStorage.setItem('theme', 'light'); });
await page.reload({ waitUntil: 'load' });
await page.waitForTimeout(2000); // 让 island 水合竞态的错误先浮出,避免误记到点击头上
const light = await sampledStyles();
// H1(诊断位,非门禁): 锁定页 React 水合竞态(已登记缺陷,待修复后转门禁)
{
  const p2 = await ctx.newPage();
  const hyd = [];
  p2.on('pageerror', (e) => { if (KNOWN_H1_HYDRATION_RE.test(String(e))) hyd.push(String(e).slice(0, 60)); });
  await p2.goto(`${BASE}/post/e2e-locked`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await p2.waitForTimeout(3000);
  await p2.close();
  if (hyd.length) {
    console.log(`  ⚠ H1 锁定页水合竞态(React #418/#423)复现 ${hyd.length} 次——已登记缺陷,暂不门禁`);
  } else {
    console.log('  · H1 本轮未见水合竞态(该竞态为间歇性)');
  }
}

await gotoClean('/');
await page.waitForTimeout(500);
await assert('D1 点击 ThemeButton → html.dark 置位', async () => {
  for (let i = 0; i < 3; i++) {
    if (await isDark()) return;
    await clickThemeIcon();
  }
  if (!(await isDark())) throw new Error('三轮点击后仍未进入暗色');
});
const dark = await sampledStyles();
await assert('D2 html 计算背景随暗色变化', async () => {
  if (light.html === dark.html) throw new Error(`html 背景未变: ${light.html}`);
});
await assert('D3 采样组件跟随暗色(顶部/底部区域至少一项变化)', async () => {
  const changed = ['header', 'footer'].filter((k) => dark[k] && light[k] && dark[k] !== light[k]);
  if (changed.length === 0) throw new Error(`顶部=${dark.header} 底部=${dark.footer} 均未变`);
});
await assert('D4 刷新后暗色持久(localStorage)', async () => {
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);
  if (!(await isDark())) throw new Error('刷新后 html.dark 丢失');
});
await assert('D5 带背景可见元素暗色未变占比 ≤ 40%', async () => {
  const collect = () => page.evaluate(() => {
    const els = [...document.querySelectorAll('body *')].filter((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 12 && r.height > 12 && cs.visibility !== 'hidden' && cs.backgroundColor !== 'rgba(0, 0, 0, 0)';
    });
    return els.slice(0, 250).map((el) => ({
      bg: getComputedStyle(el).backgroundColor,
      desc: `${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).split(' ').slice(0, 2).join('.')}`.slice(0, 56),
    }));
  });
  const darkSample = await collect();
  // 切回亮色(最多三轮)取同 DOM 位置对比
  for (let i = 0; i < 3; i++) {
    if (!(await isDark())) break;
    await clickThemeIcon();
  }
  const lightSample = await collect();
  const n = Math.min(darkSample.length, lightSample.length);
  const unchanged = [];
  for (let i = 0; i < n; i++) if (darkSample[i].bg === lightSample[i].bg) unchanged.push(darkSample[i].desc);
  const ratio = n ? unchanged.length / n : 0;
  if (unchanged.length) {
    console.log(`    · 暗色下背景未变: ${unchanged.slice(0, 6).join(' | ')}${unchanged.length > 6 ? ` 等 ${unchanged.length} 个` : ''}`);
  }
  console.log(`    · 采样 ${n} 个带背景可见元素,暗色未变 ${unchanged.length} 个(${(ratio * 100).toFixed(0)}%)`);
  if (ratio > 0.4) throw new Error(`${(ratio * 100).toFixed(0)}% 的可见元素暗色下背景未变`);
});
// 恢复基线亮色(后续套件在亮色下跑)
for (let i = 0; i < 3; i++) {
  if (!(await isDark())) break;
  await clickThemeIcon();
}
await page.evaluate(() => { localStorage.theme = 'light'; });

// ── 可见按钮/链接可点击性 ──
console.log('== 可见元素可点击性 ==');
async function clickabilitySweep(path, label) {
  await assert(`B(${label}) 可见 button/a 全部可点击`, async () => {
    await gotoClean(path);
    // 打标:统一用 data-e2e-idx 定位,规避 text/aria 命中歧义
    const items = await page.evaluate(() => {
      const vis = (el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return false;
        const cs = getComputedStyle(el);
        return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.pointerEvents !== 'none';
      };
      return [...document.querySelectorAll('button, [role="button"], a[href]')]
        .filter(vis).slice(0, 40)
        .map((el, i) => {
          el.setAttribute('data-e2e-idx', String(i));
          return {
            idx: i,
            tag: el.tagName.toLowerCase(),
            text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 20),
            href: el.getAttribute('href'),
            disabled: el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true',
          };
        });
    });
    if (items.length === 0) throw new Error('页面上没有可见可交互元素?');
    for (const it of items) {
      if (it.disabled) throw new Error(`可见但 disabled: <${it.tag}> "${it.text}"`);
      const loc = page.locator(`[data-e2e-idx="${it.idx}"]`);
      await loc.scrollIntoViewIfNeeded({ timeout: 3000 });
      if (!(await loc.boundingBox())) throw new Error(`无 boundingBox: <${it.tag}> "${it.text}"`);
    }
    // 同源链接响应抽查(<400 即可达;外链跳过)
    for (const it of items.filter((x) => x.tag === 'a' && x.href?.startsWith('/') && !x.href.startsWith('//')).slice(0, 12)) {
      const res = await page.request.get(`${BASE}${it.href}`);
      if (res.status() >= 400) throw new Error(`链接不可达 ${it.href} → ${res.status()}`);
    }
    // 逐个点击 button:不抛错、不产生页面异常(live2d 噪音已在源头过滤);
    // 每次点击前清掉上一次点击唤起的 toast——react-hot-toast 的固定容器
    // 会盖住下一个按钮,那是测试流的伪影而非产品缺陷;
    // 点击超时(水合替换子树致标记丢失)则按记录文本回退重试一次。
    const e0 = errorsBefore();
    for (const it of items.filter((x) => x.tag !== 'a').slice(0, 15)) {
      await page.evaluate(() => document.querySelectorAll('[id^="react-hot-toast"], .go2072408551').forEach((n) => n.remove()));
      // 点击可能唤起下拉/浮层(如调色盘面板)盖住下一个按钮,三层回退:
      // 原位重试 → Escape 关浮层后按文本点 → 干净页面按文本点
      try {
        await page.locator(`[data-e2e-idx="${it.idx}"]`).click({ timeout: 3000 });
      } catch {
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(250);
        try {
          await page.locator(`[data-e2e-idx="${it.idx}"]`).click({ timeout: 3000 });
        } catch {
          if (!it.text) throw new Error('标记丢失且无文本可回退');
          await gotoClean(path);
          // it.text 已被 slice(0,20) 截断——必须子串匹配,exact 会必失败
          await page.getByText(it.text, { exact: false }).first().click({ timeout: 4000 });
        }
      }
      await page.waitForTimeout(150);
    }
    // 锁定页的水合竞态(React #418/#423,见 H1 诊断位)由滚动触发水合本身
    // 产生,非点击引入——从点击异常中排除;该缺陷已单列登记。
    const fresh = pageErrors.slice(e0).filter((x) => !KNOWN_H1_HYDRATION_RE.test(x.msg));
    if (fresh.length > 0) throw new Error(`点击引发页面错误(${fresh[0].path}): ${fresh[0].msg.slice(0, 100)}`);
    console.log(`    · ${label}: ${items.length} 个可见元素全过,${items.filter((x) => x.tag !== 'a').length} 个按钮点击无页面错误`);
  });

  // 反向扫描:视觉上可点击(computed cursor:pointer)但命中测试失败的元素。
  // 正向枚举只认 button/[role]/a[href] 语义标签;span+onClick 伪按钮、点击
  // 穿透(命中落到别的元素)、pointer-events:none 继承——这一类「看起来可点
  // 但点不动」的缺陷只有视觉面能抓(真实案例:live2d 工具按钮 pointer-events
  // 继承 none,点击物理穿透到画布,CI 因 CDN 屏蔽永不挂载而漏检)。
  // 命中判据:元素中心 elementFromPoint 须落在自身或后代;落到别处即失败。
  // 多轮滚动覆盖整页(单轮只看首屏,折叠线以下的伪按钮会漏检);跨轮去重。
  await assert(`B(${label}) 视觉可点击元素无穿透/遮挡`, async () => {
    await gotoClean(path);
    const offenders = [];
    const totalHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    const viewport = page.viewportSize()?.height ?? 900;
    const steps = Math.max(1, Math.ceil(totalHeight / viewport) + 1);
    for (let round = 0; round < steps && offenders.length < 20; round++) {
      const cap = 20 - offenders.length;
      await page.evaluate((y) => window.scrollTo(0, y), round * viewport);
      await page.waitForTimeout(120);
      const found = await page.evaluate((cap) => {
        const vw = window.innerWidth, vh = window.innerHeight;
        const bad = [];
        for (const el of document.querySelectorAll('body *')) {
          if (bad.length >= cap) break;
          // 语义可交互元素由正向面逐个真点,这里只抓非语义伪按钮;
          // data-e2e-scanned 标记跨滚动轮去重。
          if (el.matches('button, a[href], input, select, textarea, label, summary, [role]')) continue;
          if (el.hasAttribute('data-e2e-scanned')) continue;
          const cs = getComputedStyle(el);
          if (cs.cursor !== 'pointer' || cs.display === 'none' || cs.visibility === 'hidden') continue;
          const r = el.getBoundingClientRect();
          if (r.width < 8 || r.height < 8) continue;
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          if (cx < 0 || cy < 0 || cx >= vw || cy >= vh) continue;
          el.setAttribute('data-e2e-scanned', '1');
          const top = document.elementFromPoint(cx, cy);
          // 可达 = 命中自身/后代(事件落在自己子树),或命中祖先(SVG 内部图形
          // 的 elementFromPoint 恒返回 <svg> 根,事件沿祖先链冒泡到真实处理器;
          // Chrome 对 pointer-events:none 子树的 svg 根也如此)。命中无关子树
          // 才是穿透/遮挡。
          const reachable = top && (top === el || el.contains(top) || top.contains(el));
          if (reachable) continue;
          bad.push({
            desc: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${String(el.className?.baseVal ?? el.className).split(' ').slice(0, 2).join('.')}`.slice(0, 70),
            hit: top ? `${top.tagName.toLowerCase()}${top.id ? '#' + top.id : ''}` : 'null(视口外)',
          });
        }
        return bad;
      }, cap);
      offenders.push(...found);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    if (offenders.length) {
      const d = offenders[0];
      throw new Error(`${offenders.length} 个 cursor:pointer 元素命中失败,如 <${d.desc}> 实际命中 ${d.hit}`);
    }
  });
}
await clickabilitySweep('/', '首页');
await clickabilitySweep('/timeline', '时间线');
await clickabilitySweep('/archive', '归档');
await clickabilitySweep('/tag', '标签');
await clickabilitySweep('/post/e2e-normal', '正常文详情');
await clickabilitySweep('/post/e2e-locked', '锁定文详情');

// ── 站内链接完整性(2026-10-04 事故面:timeline 相对路径死链 /post<slug>
// 只在语料规模 + timeline 模板出现,旧 sweep 每页只抽查前 12 条且不扫
// timeline,全部漏掉)──
console.log('== 站内链接完整性 ==');
await assert('主要页面全部同源链接零死链', async () => {
  const entries = ['/', '/timeline', '/archive', '/tag', '/category', '/post/e2e-normal'];
  const hrefs = new Set();
  for (const p of entries) {
    const res = await page.request.get(`${BASE}${p}`);
    if (res.status() >= 400) throw new Error(`入口页 ${p} → ${res.status()}`);
    const html = await res.text();
    for (const m of html.matchAll(/href="(\/[^"#]*)"/g)) hrefs.add(m[1]);
  }
  if (hrefs.size < 10) throw new Error(`爬到的站内链接过少(${hrefs.size}),页面疑似没渲染内容`);
  for (const href of hrefs) {
    // 主题自有端点走 POST 语义/平台管理面,不在 GET 死链语义内
    if (href.startsWith('/api/') || href === '/admin' || href.startsWith('/admin/')) continue;
    const res = await page.request.get(`${BASE}${href}`);
    if (res.status() >= 400) throw new Error(`死链 ${href} → ${res.status()}`);
  }
});
await assert('未知路径返回真 404 并渲染 404 页', async () => {
  // 两层未知面都要盖:根路径未知页,与 /post/* 下未知 slug——后者曾 302 弹
  // /admin/(page.request.get 跟随重定向后拿到 200,只测根路径必漏)。
  for (const p of ['/e2e-no-such-page-404', '/post/e2e-no-such-post-404']) {
    const res = await page.request.get(`${BASE}${p}`);
    if (res.status() !== 404) throw new Error(`未知路径 ${p} 返回 ${res.status}, want 404`);
    const html = await res.text();
    if (!html.includes('此页面不存在') && !html.includes('文章不存在')) {
      throw new Error(`未知路径 ${p} 响应缺少 404 页文案`);
    }
  }
});

// ── 导航滚动交互(2026-10-04 事故面:BackToTop 捕获阶段吞 scroll 事件 +
// headroom tolerance 0 → 上滑 nav 弹不出)──
console.log('== 导航滚动交互 ==');
await assert('N1 下滑 nav 收起,上滑 nav 弹出', async () => {
  await gotoClean('/timeline');
  // 种子页可能不足一屏:测试注入最小高度,让 scrollY 确定性到达阈值
  // (headroom 只看 scrollY,与内容高度无关)。
  await page.evaluate(() => {
    document.documentElement.style.minHeight = '3000px';
    document.body.style.minHeight = '3000px';
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.evaluate(() => window.scrollTo(0, 1200));
  await page.waitForTimeout(400);
  const unpinned = await page.evaluate(
    () => document.querySelector('#nav')?.classList.contains('headroom--unpinned') ?? false,
  );
  if (!unpinned) throw new Error('下滑 1200px 后 nav 未收起(headroom 未生效)');
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(500);
  const pinned = await page.evaluate(() => {
    const nav = document.querySelector('#nav');
    return !nav.classList.contains('headroom--unpinned') || nav.getBoundingClientRect().top >= -1;
  });
  if (!pinned) throw new Error('上滑后 nav 未弹出');
});

// ── 主题按钮语义(2026-10-04 事故面:调色盘按钮逐字复制 sun/moon 图标,
// 与明暗切换按钮无法区分;纯渲染错误不抛 pageerror,B sweep 拦不住)──
console.log('== 主题/调色盘按钮语义 ==');
await assert('P1 调色盘与明暗切换按钮图标可区分且面板可开', async () => {
  await gotoClean('/');
  const visibleIconPath = await page.evaluate((selector) => {
    const buttons = [...document.querySelectorAll(selector)];
    const btn = buttons.find((el) => el.getBoundingClientRect().width > 0);
    const vis = [...(btn?.querySelectorAll('svg') ?? [])].find((el) => el.getBoundingClientRect().width > 0);
    return vis?.querySelector('path')?.getAttribute('d')?.slice(0, 60) ?? null;
  }, THEME_BUTTON);
  const palettePath = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === '切换调色盘',
    );
    return btn?.querySelector('path')?.getAttribute('d')?.slice(0, 60) ?? null;
  });
  if (!visibleIconPath) throw new Error('找不到可见的明暗切换图标');
  if (!palettePath) throw new Error('找不到调色盘按钮图标');
  if (visibleIconPath === palettePath) throw new Error('调色盘图标与明暗切换图标相同(语义不可区分)');
  await page.locator('button[aria-label="切换调色盘"]').click({ timeout: 4000 });
  await page.waitForSelector('text=跟随系统', { timeout: 4000 });
});

// ── 解锁交互(浏览器级行为) ──
console.log('== 解锁交互 ==');
await assert('U1 锁定文错误密码 → toast「密码错误」', async () => {
  await gotoClean('/post/e2e-locked');
  await page.fill('input[type=password]', 'wrong-password');
  await page.locator('button.grow-0, button:has-text("确认")').first().click({ timeout: 6000 });
  await page.waitForSelector('text=密码错误', { timeout: 6000 });
});
// U2 正确密码全链路:提交 → Go 校验签发 path 限定解锁 cookie(Astro 端点
// 中继 Set-Cookie)→ 正文出现;reload 凭 cookie 免密重看。该链路是
// 5282e481(base 前缀断裂)的事故面,只有正确密码能覆盖。
await assert('U2 锁定文正确密码 → 解锁端点 200 + 解锁 cookie', async () => {
  await gotoClean('/post/e2e-locked');
  const unlockResp = page.waitForResponse(r => r.url().includes('/api/unlock'), { timeout: 10000 });
  await page.fill('#post-card input[type=password]', 'E2ELOCKPW1');
  await page.locator('#post-card button').first().click({ timeout: 6000 });
  const r = await unlockResp;
  if (r.status() !== 200) throw new Error(`unlock 端点 ${r.status()}`);
  const body = await r.json();
  if (!String(body.html).includes('SECRET-E2E-LOCKED')) {
    throw new Error('unlock 响应缺少正文 html');
  }
  // Set-Cookie 中继(path 限定 /post/<slug>,HttpOnly——page JS 与
  // headers() 均不可见,须查 context cookie;页面渲染由 UnLockCard 成功
  // 分支的 reload 完成,不重复断言渲染时序)
  const unlockCookie = (await page.context().cookies(`${BASE}/post/e2e-locked`))
    .find(c => c.name.startsWith('vb-unlock-'));
  if (!unlockCookie) throw new Error('unlock 响应未设置 vb-unlock-* cookie');
  if (unlockCookie.path !== '/post/e2e-locked') {
    throw new Error(`unlock cookie path = ${unlockCookie.path}, want /post/e2e-locked`);
  }
});

// ── 编辑器 UI ──
console.log('== 编辑器 UI ==');
await assert('ED1 /login 登录进入 /admin', async () => {
  const PASSWORD = resolvePassword();
  if (!PASSWORD) throw new Error('缺 E2E_ADMIN_PASSWORD/PW_FILE');
  await gotoClean('/login');
  await page.fill('input[name=email]', EMAIL);
  await page.fill('input[name=password]', PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForURL('**/admin**', { timeout: 10000 });
});
await assert('ED2 /admin/edit/new bytemd 挂载', async () => {
  await gotoClean('/admin/edit/new');
  await page.waitForSelector('#bytemd-editor .CodeMirror', { timeout: 15000 });
});
await assert('ED3 CodeMirror 输入同步 #post-content', async () => {
  await page.click('#bytemd-editor .CodeMirror-scroll', { timeout: 6000 });
  await page.keyboard.type('E2E-EDITOR-BINDING-MARKER');
  await page.waitForFunction(
    () => document.querySelector('#post-content')?.value.includes('E2E-EDITOR-BINDING-MARKER'),
    { timeout: 5000 },
  );
});
await assert('ED4 /admin/edit/new 保存草稿并更新 URL（验证打包 <script> 端到端有效）', async () => {
  await page.fill('#f-title', 'E2E-BROWSER-SAVE-MARKER');
  await page.fill('#f-path', '/e2e-browser-save');
  await page.click('#btn-save');
  await page.waitForURL(/\/admin\/edit\/(?!new\b)[^/?#]+/, { timeout: 10000 });
  await page.waitForFunction(
    () => (document.getElementById('save-state')?.textContent || '').includes('已保存'),
    { timeout: 5000 },
  );
  // 清理本条浏览器创建的测试文章（pathname=/e2e-browser-save 也受收尾 journey 兜底清理）
  const createdId = new URL(page.url()).pathname.split('/').pop();
  if (createdId && createdId !== 'new') {
    await page.evaluate(async (id) => {
      await self.vanblog?.pb?.collection('posts').delete(id);
    }, createdId).catch(() => {});
  }
});
await assert('ED5 /admin/site 站点设置与自定义代码预加载就绪', async () => {
  await gotoClean('/admin/site');
  await page.waitForSelector('#site-form', { timeout: 10000 });
  // 自定义代码 404 空态下预加载完成后按钮解锁（CORN-17 #08）
  await page.waitForFunction(
    () => {
      const btn = document.getElementById('custom-code-save');
      return !!btn && !btn.disabled;
    },
    { timeout: 10000 },
  );
});

// ── 全局兜底：整个浏览器旅程期间不允许出现未豁免的页面异常 ──
await assert('ED6 后台登录/编辑器/站点设置全程零页面异常（仅排除 /admin/site 预览 iframe 首页的已登记 H1）', async () => {
  const adminErrors = pageErrors.filter((x) => {
    const isAdminRoute = x.path === '/login' || x.path === '/admin' || x.path.startsWith('/admin/');
    if (!isAdminRoute) return false;
    // /admin/site 内嵌 <iframe id="site-preview-frame" src="/"> 加载前台首页，
    // 其 React island 可能触发已登记的 H1 水合竞态；后台自身无 React，其他任何异常零豁免。
    if (x.path === '/admin/site' && KNOWN_H1_HYDRATION_RE.test(x.msg)) return false;
    return true;
  });
  if (adminErrors.length > 0) {
    for (const e of [...new Set(adminErrors.map((x) => `[${x.path}] ${x.msg}`))]) {
      console.log(`    · admin pageError: ${e}`);
    }
    throw new Error(`后台流程发现 ${adminErrors.length} 条页面异常: [${adminErrors[0].path}] ${adminErrors[0].msg}`);
  }
});
await assert('G1 全程零未豁免页面异常 (除已登记 H1 外 pageErrors === 0)', async () => {
  const h1Count = pageErrors.filter((x) => KNOWN_H1_HYDRATION_RE.test(x.msg)).length;
  const unexpected = pageErrors.filter((x) => !KNOWN_H1_HYDRATION_RE.test(x.msg));
  if (h1Count > 0) {
    console.log(`    · G1 跳过已登记 H1 水合竞态 ${h1Count} 条（待 H1 修复后收紧）`);
  }
  if (unexpected.length > 0) {
    for (const e of [...new Set(unexpected.map((x) => `[${x.path}] ${x.msg}`))]) {
      console.log(`    · unexpected pageError: ${e}`);
    }
    throw new Error(`发现 ${unexpected.length} 条未豁免页面异常: [${unexpected[0].path}] ${unexpected[0].msg}`);
  }
});

await browser.close();

// ── 收尾:再跑一次 journey,清掉浏览器套件的种子残留 ──
if (process.env.E2E_SKIP_JOURNEY !== '1') {
  runJourney(false);
}

console.log(`\n════ 浏览器旅程: PASS=${passed} FAIL=${failed} ════`);
process.exit(failed > 0 ? 1 : 0);
