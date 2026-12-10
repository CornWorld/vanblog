// 首页/分页页概览 mermaid 渲染（原版 bytemd Viewer 概览行为；导出工具栏仅文章页）。
// 选择器对齐 PostCard 内容根（双层 .markdown-body，vendor 化后已无 .post-viewer）。
const codes = document.querySelectorAll('.markdown-body code.language-mermaid');
if (codes.length > 0) {
  void renderMermaid();
}

async function renderMermaid() {
  // mermaid 12 的浏览器下限比站点其余脚本高(Safari 17.4),按需动态加载:
  // 没有图表的页面不下载它,旧浏览器也只影响图表本身。
  const { default: mermaid } = await import('mermaid');

  // v12 的默认外观换成了 neo + ELK 布局,这里钉回 11 的经典外观和 dagre 布局。
  mermaid.initialize({
    startOnLoad: false,
    theme: document.documentElement.classList.contains('dark') ? 'dark' : 'default',
    look: 'classic',
    layout: 'dagre',
  });
  codes.forEach((code) => {
    const wrapper = document.createElement('pre');
    wrapper.className = 'mermaid';
    wrapper.textContent = code.textContent;
    code.parentElement?.replaceWith(wrapper);
  });
  await mermaid.run();
}
