import * as vscode from 'vscode';

function icon(body: string): string {
  return `<svg viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
}

const chevronLeft = icon('<path d="M10 3 5 8l5 5"/>');
const chevronRight = icon('<path d="M6 3l5 5-5 5"/>');
const plusIcon = icon('<path d="M8 3v10M3 8h10"/>');
const fitIcon = icon('<path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/>');
const rotateIcon = icon('<path d="M13.5 5.5A6 6 0 1 0 14 9"/><path d="M13.5 2v4h-4"/>');
const revealIcon = icon('<path d="M2 4h5l1.5 2H14v6H2z"/><path d="M2 4v8"/>');
const downloadIcon = icon('<path d="M8 2v8m0 0 3-3m-3 3L5 7M2 12v2h12v-2"/>');
const refreshIcon = icon('<path d="M13 5V2l2.5 2.5L13 7V4a5 5 0 1 0 .5 5"/>');
const sidebarIcon = icon('<rect x="2" y="2" width="12" height="12" rx="1"/><path d="M6 2v12"/>');
const externalIcon = icon('<path d="M9 3h4v4M13 3 7 9"/><path d="M11 10v3H3V5h3"/>');
const printIcon = icon('<rect x="4" y="6" width="8" height="6" rx="1"/><path d="M6 6V3h4v3M6 9.5h4"/>');

export function buildHtml(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  showBanner: boolean
): string {
  const mediaRoot = vscode.Uri.joinPath(extensionUri, 'dist', 'media');
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'webview.bundle.js'));
  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'preview.css'));

  const csp = [
    "default-src 'none'",
    `img-src ${webview.cspSource} data: blob: https: http:`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `font-src ${webview.cspSource} data:`,
    `script-src ${webview.cspSource}`,
    `worker-src ${webview.cspSource} blob:`,
    `connect-src ${webview.cspSource} blob: data:`
  ].join('; ');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${styleUri}">
  <title>文件预览</title>
</head>
<body class="${showBanner ? '' : 'no-toolbar'}">
  <header id="commandbar">
    <span id="file-name"></span>
    <div id="context-controls">
      <div id="pdf-controls" class="hidden">
        <button id="pdf-prev" class="icon-btn" type="button" title="上一页" aria-label="上一页">${chevronLeft}</button>
        <span id="page-indicator" class="numeric">1 / 1</span>
        <button id="pdf-next" class="icon-btn" type="button" title="下一页" aria-label="下一页">${chevronRight}</button>
        <span class="control-divider"></span>
        <button id="zoom-out" class="icon-btn" type="button" title="缩小" aria-label="缩小">−</button>
        <button id="zoom-in" class="icon-btn" type="button" title="放大" aria-label="放大">${plusIcon}</button>
        <button id="fit-width" class="icon-btn" type="button" title="适合宽度" aria-label="适合宽度">${fitIcon}</button>
        <button id="rotate-page" class="icon-btn" type="button" title="旋转页面" aria-label="旋转页面">${rotateIcon}</button>
      </div>
    </div>
    <span class="command-spacer"></span>
    <div id="view-actions">
      <button class="icon-btn" type="button" data-action="openExternally" title="用系统程序打开" aria-label="用系统程序打开">${externalIcon}</button>
      <button class="icon-btn" type="button" data-action="print" title="打印" aria-label="打印">${printIcon}</button>
      <button class="icon-btn" type="button" data-action="revealFile" title="在资源管理器中显示" aria-label="在资源管理器中显示">${revealIcon}</button>
      <button class="icon-btn" type="button" data-action="downloadFile" title="下载文件" aria-label="下载文件">${downloadIcon}</button>
      <button class="icon-btn" type="button" data-action="reload" title="刷新预览" aria-label="刷新预览">${refreshIcon}</button>
      <button class="icon-btn" type="button" data-action="toggleSidebar" title="显示 / 隐藏侧栏" aria-label="显示 / 隐藏侧栏">${sidebarIcon}</button>
    </div>
  </header>

  <div id="workspace">
    <aside id="sidebar" class="hidden" aria-label="文档导航"></aside>
    <main id="page"></main>
    <div id="status">正在加载…</div>
  </div>

  <footer id="statusbar">
    <div id="sheetbar" class="hidden" aria-label="工作表"></div>
    <div id="statusline">
      <span id="type-badge">文件</span>
      <span id="status-info"></span>
      <span class="command-spacer"></span>
      <span id="zoom-label" class="numeric">100%</span>
      <span class="read-only">只读预览</span>
    </div>
  </footer>

  <script src="${scriptUri}"></script>
</body>
</html>`;
}
