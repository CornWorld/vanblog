/**
 * Live2D Companion — Full widget with tools, tips, model switching.
 *
 * Uses stevenjoezhang/live2d-widget via CDN. The widget manages its own
 * canvas, toolbar, tips, and model loading. This script:
 *   1. Reads server-side config injected by the pack page (or DEFAULT_CONFIG)
 *   2. Loads autoload.js (which calls initWidget internally)
 *   3. Provides graceful fallback if CDN fails
 *   4. Exposes window.live2dCompanion API for the config page
 *   5. Persists config to PocketBase collection `live2d_config` (admin only)
 */

// ─── Default Configuration ────────────────────────────────────
// 加载源(source,配置面板可选,附优缺点):
//   auto(默认)= 本地 vendored 优先,widgetPath(CDN)兜底
//   local       = 仅本地 vendored 副本——零第三方依赖,版本随镜像
//   cdn         = 仅 CDN——始终上游构建,依赖第三方可用性
// widgetPath 语义 = 「CDN 源地址」(cdn 模式使用;auto 模式作兜底)。
// 模型资产(cdnPath/live2d_api)体积大且授权复杂,保持 CDN + 失败静默降级。
const WIDGET_CDN_PATH =
  "https://fastly.jsdelivr.net/npm/live2d-widgets@1.0.1/dist/";
const SOURCE_VALUES = ["auto", "local", "cdn"];
const DEFAULT_CONFIG = {
  source: "auto",
  widgetPath: WIDGET_CDN_PATH,
  cdnPath: "https://fastly.jsdelivr.net/gh/fghrsh/live2d_api/",
  modelId: 0,
  modelTexturesId: 53,
  tools: [
    "hitokoto",
    "switch-model",
    "switch-texture",
    "photo",
    "info",
    "quit",
  ],
  minWidth: 768,
};

const COLLECTION = "live2d_config";

// ─── Load SSR-injected config ─────────────────────────────────
function loadSsrConfig() {
  const node = document.getElementById("l2d-ssr-data");
  if (!node) return null;
  try {
    const data = JSON.parse(node.textContent || "{}");
    return data.serverConfig || null;
  } catch {
    console.warn("[live2d-companion] failed to parse SSR config");
    return null;
  }
}

// 本脚本从 /pack-static/live2d-companion/ 直接服役(运行时清单注入,P0),
// widget 目录是它的兄弟目录——相对 import.meta.url 一跳即达。
// 历史注记:旧构建管线把本脚本哈希进 /_astro/,曾需 "../pack-static/…"
// 回退到站点根;新链路下那是双重前缀 bug(2026-10-03 浏览器实测发现)。
// dev 例外:astro dev 下 Vite 以 /@fs/<绝对路径> 服役本文件,vite:asset-
// import-meta-url 会改写可静态分析的 new URL——dev 分支改为站点根绝对路径,
// 由集成的 /pack-static dev 中间件服役;相对段用变量间接避免静态改写。
function deriveLocalWidgetPath() {
  try {
    const self = import.meta.url;
    const rel = "widget/";
    if (self.includes("/@fs/")) {
      return new URL("/pack-static/live2d-companion/widget/", self).href;
    }
    return new URL(rel, self).href;
  } catch {
    // URL 解析失败(理论不可达),交由 CDN 兜底
  }
  return "";
}

// widgetPath(CDN 地址)是配置项;本地 vendored 路径不进配置——由
// widgetCandidates() 按运行时 import.meta.url 推导(见下)。
const CONFIG = {
  ...DEFAULT_CONFIG,
  ...(loadSsrConfig() || {}),
};

// ─── Widget runtime error guard ───────────────────────────────
// live2d-widgets@1.0.1 的 followPointer 在模型未就绪时读 null.hitTest
// 抛 TypeError(快速指针移动/合成点击均可触发,上游未设防)。在 window
// 捕获阶段拦下该包抛出的错误:阻止默认上报,只提示一次。升级 widget
// 依赖修复后此守卫可移除。
// 路径匹配需同时覆盖两种服役形态:CDN(文件名含 live2d-widgets)与本地
// vendored(/pack-static/live2d-companion/widget/,文件名不含该关键字)。
(function guardWidgetErrors() {
  let warned = false;
  const fromWidget = (filename) =>
    typeof filename === "string" &&
    (filename.includes("live2d-widgets") ||
      filename.includes("live2d-companion/widget/"));
  window.addEventListener(
    "error",
    (ev) => {
      if (!fromWidget(ev.filename)) return;
      ev.preventDefault();
      if (!warned) {
        warned = true;
        console.warn(
          "[live2d-companion] widget runtime error suppressed (known live2d-widgets@1.0.1 followPointer issue)"
        );
      }
    },
    true
  );
})();

// ─── State ────────────────────────────────────────────────────
const NAMESPACE = "live2d-companion";
const ROOT_SELECTOR = `[data-vanblog-pack="${NAMESPACE}"]`;
let widgetRoot = null;
let fallbackShown = false;

// ─── DOM helper ───────────────────────────────────────────────
function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "className") node.className = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on") && typeof value === "function")
      node.addEventListener(key.slice(2).toLowerCase(), value);
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (typeof child === "string")
      node.appendChild(document.createTextNode(child));
    else if (child) node.appendChild(child);
  }
  return node;
}

// ─── Mobile gate ──────────────────────────────────────────────
function checkMobile() {
  const hide = window.innerWidth < CONFIG.minWidth;
  const waifu = document.getElementById("waifu");
  if (waifu) waifu.style.display = hide ? "none" : "";
  if (widgetRoot) widgetRoot.style.display = hide ? "none" : "";
}

// ─── Main init ────────────────────────────────────────────────
function startLoad() {
  if (!widgetRoot) return;
  widgetRoot.dataset.state = "loading";
  loadWidgetScript()
    .then(() => {
      widgetRoot.dataset.state = "ready";
      moveWidgetIntoNamespace();
      checkMobile();
    })
    .catch((err) => {
      console.warn("[live2d-companion] widget load failed", err);
      renderFallback(err);
    });
}

function init() {
  if (document.querySelector(ROOT_SELECTOR)) return;

  widgetRoot = el("div", {
    dataset: { vanblogPack: NAMESPACE },
    "aria-label": "Live2D 看板娘",
  });
  document.body.append(widgetRoot);

  window.addEventListener("resize", checkMobile);
  checkMobile();
  startLoad();
}

function moveWidgetIntoNamespace() {
  const waifu = document.getElementById("waifu");
  if (waifu && widgetRoot && !widgetRoot.contains(waifu)) {
    widgetRoot.append(waifu);
  }
}

function loadScriptOnce(src, timeoutMs) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;

    // Hard timeout: reject and remove the tag so a late-loading script
    // cannot inject an orphaned widget after we moved on.
    const hardTimeout = setTimeout(() => {
      script.remove();
      reject(new Error("widget script timeout: " + src));
    }, timeoutMs);

    script.onerror = () => {
      clearTimeout(hardTimeout);
      reject(new Error("widget script unavailable: " + src));
    };
    script.onload = () => {
      clearTimeout(hardTimeout);
      resolve();
    };

    document.head.append(script);
  });
}

function waitForWaifuMount(timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    const poll = setInterval(() => {
      if (document.getElementById("waifu")) {
        clearInterval(poll);
        resolve(true);
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(poll);
        resolve(false);
      }
    }, 200);
  });
}

async function loadWidgetScript() {
  // 全站配置获取:面板配置存在 live2d_config(admin 写),读规则公开——
  // 匿名访客页面在此拉取,使 source 对全站生效(此前仅 pack 页面经 SSR
  // 注入生效)。拉取失败/无记录 → DEFAULT_CONFIG 兜底。
  try {
    const res = await fetch(
      "/api/collections/live2d_config/records?perPage=1",
    );
    if (res.ok) {
      const record = (await res.json()).items?.[0];
      if (record) {
        for (const key of [
          "source",
          "widgetPath",
          "cdnPath",
          "modelId",
          "modelTexturesId",
          "tools",
          "minWidth",
        ]) {
          if (record[key] !== undefined && record[key] !== null) {
            CONFIG[key] = record[key];
          }
        }
      }
    }
  } catch {
    // 网络失败 → 默认配置
  }
  // 候选链按配置面板的 source 决定(CONFIG.source):
  //   auto(默认)= [本地 vendored, widgetPath(CDN)]  本地优先,CDN 兜底
  //   local       = [本地 vendored]                   零第三方依赖
  //   cdn         = [widgetPath(CDN)]                 始终上游构建
  // ⚠️ 只在「脚本本身加载失败」(404/超时)时才换下一个候选;脚本一旦成功
  // 执行,绝不再加载第二份——经典脚本顶层声明是全局词法环境,第二份在解析
  // 期即 SyntaxError(生产实锤)。挂载慢就等它自己出现。
  const candidates = widgetCandidates();
  for (const base of candidates) {
    try {
      await loadScriptOnce(base + "autoload.js", 10000);
      // autoload.js 异步注入 #waifu;短暂轮询确认挂载,便于
      // moveWidgetIntoNamespace() 把它迁入命名空间根。超时未挂载也不再
      // 换源(见上),widget 可能随后自己出现。
      await waitForWaifuMount(8000);
      return;
    } catch (err) {
      console.warn("[live2d-companion] widget source unavailable:", err.message);
    }
  }
  throw new Error("all widget sources unavailable");
}

function widgetCandidates() {
  const local = deriveLocalWidgetPath();
  switch (SOURCE_VALUES.includes(CONFIG.source) ? CONFIG.source : "auto") {
    case "local":
      return local ? [local] : [];
    case "cdn":
      return [CONFIG.widgetPath].filter(Boolean);
    default:
      return [local, CONFIG.widgetPath].filter(Boolean);
  }
}


// ─── Fallback ─────────────────────────────────────────────────
function renderFallback(error) {
  if (fallbackShown) return;
  fallbackShown = true;
  widgetRoot.dataset.state = "fallback";

  const card = el(
    "div",
    { className: `${NAMESPACE}__fallback-card`, role: "status" },
    [
      el(
        "div",
        { className: `${NAMESPACE}__fallback-avatar`, "aria-hidden": "true" },
        "🌸"
      ),
      el(
        "p",
        { className: `${NAMESPACE}__fallback-message` },
        "Failed to load companion widget. Please check your network connection."
      ),
      el(
        "button",
        {
          type: "button",
          className: `${NAMESPACE}__fallback-retry`,
          onClick: () => {
            fallbackShown = false;
            widgetRoot.innerHTML = "";
            startLoad();
          },
        },
        "Retry"
      ),
    ]
  );
  widgetRoot.append(card);
}

// ─── Backend persistence ──────────────────────────────────────
async function fetchConfigRecordId() {
  const pb = self.vanblog?.pb;
  if (!pb) throw new Error("PocketBase client unavailable");
  try {
    const record = await pb.collection(COLLECTION).getFirstListItem("1=1");
    return record.id;
  } catch (err) {
    // 仅确认 404（表空）时返回 null 允许 create；超时/网络/5xx 向上抛错，
    // 防止在已有记录时误新建重复配置行。
    if (err && typeof err === "object" && Number(err.status) === 404) {
      return null;
    }
    throw err;
  }
}

async function upsertConfig(payload) {
  const pb = self.vanblog.pb;
  if (!pb) throw new Error("PocketBase client unavailable");
  const existingId = await fetchConfigRecordId();
  if (existingId) {
    return pb.collection(COLLECTION).update(existingId, payload);
  }
  const created = await pb.collection(COLLECTION).create(payload);
  return created;
}

// ─── Public API for config page ───────────────────────────────
window.live2dCompanion = {
  getConfig() {
    return { ...CONFIG };
  },
  getDefaultConfig() {
    return { ...DEFAULT_CONFIG };
  },
  async saveConfig(newConfig) {
    const merged = { ...DEFAULT_CONFIG, ...CONFIG, ...newConfig };
    if (!SOURCE_VALUES.includes(merged.source)) merged.source = "auto";
    await upsertConfig(merged);
    Object.assign(CONFIG, merged);
    return merged;
  },
  async resetConfig() {
    await upsertConfig({ ...DEFAULT_CONFIG });
    Object.assign(CONFIG, DEFAULT_CONFIG);
    return { ...DEFAULT_CONFIG };
  },
  reload() {
    location.reload();
  },
};

// ─── Boot ─────────────────────────────────────────────────────
// 装饰性组件走闲置通道:不占首屏关键路径,也避开与 React island 水合的
// 时序纠缠。requestIdleCallback 带 timeout 上限,空闲不出现时最迟 2s 执行。
function startWhenIdle(fn) {
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(fn, { timeout: 2000 });
  } else {
    setTimeout(fn, 1);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => startWhenIdle(init));
} else {
  startWhenIdle(init);
}
