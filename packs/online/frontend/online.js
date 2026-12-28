/**
 * online pack 前端 —— 当前在线（纯展示，非热点）。
 *
 * 与文章浏览计数解耦：计数走平台 Go 层（theme 在文章页触发
 * POST /api/vanblog/visits/record），本脚本只做在线心跳——
 * 每 30s 一次 GET /api/packs/online 登记会话并刷新在线人数，
 * 渲染到 `#pack-online` 挂载点（无挂载点时：若 <footer> 位于
 * <astro-island> 内则紧跟其后挂载以免篡改水合子树，否则追加
 * 到 <footer> 内）。失败静默。
 */
(() => {
  const SESSION_KEY = "vanblog-online-session";
  const API = "/api/packs/online";
  const HEARTBEAT_MS = 30_000;

  let sessionId;
  try {
    sessionId = localStorage.getItem(SESSION_KEY);
    if (!sessionId) {
      sessionId =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : "s" + Date.now() + Math.random().toString(36).slice(2);
      localStorage.setItem(SESSION_KEY, sessionId);
    }
  } catch {
    sessionId = "s" + Date.now();
  }

  function mountNode() {
    let el = document.getElementById("pack-online");
    if (el) return el;
    const footer = document.querySelector("footer");
    if (!footer) return null;
    el = document.createElement("div");
    el.id = "pack-online";
    // <footer> 若位于 <astro-island>（React/Vue 等水合子树）内部，
    // 绝不能往其内部 appendChild——水合前插入异物会触发 React #418
    // 并在客户端重建时把挂载节点抹掉。改为紧跟 <astro-island> 之后挂载。
    const island =
      typeof footer.closest === "function"
        ? footer.closest("astro-island")
        : null;
    if (island && typeof island.insertAdjacentElement === "function") {
      el.className = "mt-1 text-center text-sm dark:text-dark";
      island.insertAdjacentElement("afterend", el);
    } else {
      el.className = "mt-1";
      footer.appendChild(el);
    }
    return el;
  }

  function render(online) {
    const el = mountNode();
    if (!el) return;
    el.textContent = "";
    const span = document.createElement("span");
    span.className = "select-none text-sm";
    span.textContent = `👀 当前在线 ${online}`;
    el.appendChild(span);
  }

  async function call() {
    try {
      const res = await fetch(
        `${API}?session=${encodeURIComponent(sessionId)}`,
        { headers: { Accept: "application/json" } },
      );
      if (!res.ok) return;
      const data = await res.json();
      if (data && typeof data.online === "number") render(data.online);
    } catch {
      /* network/parse errors: silent */
    }
  }

  function boot() {
    call();
    setInterval(call, HEARTBEAT_MS);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
