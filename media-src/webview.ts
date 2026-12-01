import { renderAsync } from 'docx-preview';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf';

interface VsCodeApi {
  postMessage(message: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

interface HostMessage {
  type?: string;
  base64?: string;
  filename?: string;
  workerUri?: string;
  standardFontsUri?: string;
  maxTableRows?: number;
  pdfScale?: number;
  fileSize?: number;
  message?: string;
  visible?: boolean;
}

const vscode = acquireVsCodeApi();

const pageElement = document.getElementById('page') as HTMLElement;
const workspaceElement = document.getElementById('workspace') as HTMLElement;
const statusElement = document.getElementById('status') as HTMLElement;
const sidebarElement = document.getElementById('sidebar') as HTMLElement;
const sheetbarElement = document.getElementById('sheetbar') as HTMLElement;
const pdfControlsElement = document.getElementById('pdf-controls') as HTMLElement;
const pageIndicatorElement = document.getElementById('page-indicator') as HTMLElement;
const zoomLabelElement = document.getElementById('zoom-label') as HTMLElement;
const typeBadgeElement = document.getElementById('type-badge') as HTMLElement;
const statusInfoElement = document.getElementById('status-info') as HTMLElement;
const fileNameElement = document.getElementById('file-name') as HTMLElement;

let renderId = 0;
let currentType = '';
let currentFileSize = 0;
let imageInfo = '';
let sheetCount = 0;
let pdfDoc: pdfjsLib.PDFDocumentProxy | undefined;
let pdfBaseScale = 0.85;
let viewZoom = 1;
let pdfRotation = 0;
let pdfCurrentPage = 1;
let pdfScrollFrame = 0;
let sidebarHiddenByUser = false;
let refreshSheetNav: (() => void) | undefined;

const sidebarMinWidth = 120;
const sidebarReserveWidth = 220;

function setStatus(text: string, kind: 'info' | 'error' | 'hidden'): void {
  statusElement.textContent = text;
  statusElement.className = kind;
}

function clearPage(): void {
  pageElement.replaceChildren();
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getExtension(filename: string): string {
  const index = filename.lastIndexOf('.');
  return index < 0 ? '' : filename.slice(index + 1).toLowerCase();
}

function imageMime(ext: string): string | undefined {
  const mimes: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    avif: 'image/avif',
    svg: 'image/svg+xml'
  };
  return mimes[ext];
}

function isWorkbook(ext: string): boolean {
  return ext === 'xlsx' || ext === 'xlsm' || ext === 'xlsb';
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function typeLabel(ext: string): string {
  const labels: Record<string, string> = {
    docx: 'DOCX',
    doc: 'DOC',
    xlsx: 'XLSX',
    xlsm: 'XLSM',
    xlsb: 'XLSB',
    xls: 'XLS',
    pdf: 'PDF',
    txt: 'TXT',
    png: 'PNG',
    jpg: 'JPG',
    jpeg: 'JPG',
    gif: 'GIF',
    webp: 'WEBP',
    bmp: 'BMP',
    ico: 'ICO',
    avif: 'AVIF',
    svg: 'SVG'
  };
  return labels[ext] ?? 'FILE';
}

function updateUi(): void {
  const isPdf = currentType === 'pdf';
  const totalPages = pdfDoc?.numPages ?? 1;

  pageIndicatorElement.textContent = `${pdfCurrentPage} / ${totalPages}`;
  zoomLabelElement.textContent = `${Math.round(viewZoom * 100)}%`;
  typeBadgeElement.textContent = typeLabel(currentType);

  const details: string[] = [];
  if (isPdf) details.push(`第 ${pdfCurrentPage} / ${totalPages} 页`);
  if (isWorkbook(currentType)) details.push(`${sheetCount} 个工作表`);
  if (imageInfo) details.push(imageInfo);
  if (currentFileSize > 0) details.push(formatSize(currentFileSize));
  statusInfoElement.textContent = details.join(' · ');

  (document.getElementById('pdf-prev') as HTMLButtonElement).disabled = pdfCurrentPage <= 1;
  (document.getElementById('pdf-next') as HTMLButtonElement).disabled =
    pdfCurrentPage >= totalPages;

  const showSidebar = !sidebarHiddenByUser && sidebarElement.childElementCount > 0;
  sidebarElement.classList.toggle('hidden', !showSidebar);
}

function setupSidebarResizer(): void {
  const resizer = document.createElement('div');
  resizer.id = 'sidebar-resizer';
  resizer.setAttribute('role', 'separator');
  resizer.setAttribute('aria-orientation', 'vertical');
  resizer.setAttribute('aria-label', '调整侧栏宽度');
  workspaceElement.insertBefore(resizer, pageElement);

  let dragging = false;
  const applyWidth = (clientX: number): void => {
    const maxWidth = Math.max(sidebarMinWidth, window.innerWidth - sidebarReserveWidth);
    const requested = clientX - workspaceElement.getBoundingClientRect().left;
    sidebarElement.style.flexBasis = `${Math.max(sidebarMinWidth, Math.min(requested, maxWidth))}px`;
  };

  resizer.addEventListener('pointerdown', (event) => {
    dragging = true;
    resizer.setPointerCapture(event.pointerId);
    document.body.classList.add('resizing-sidebar');
  });
  resizer.addEventListener('pointermove', (event) => {
    if (dragging) applyWidth(event.clientX);
  });
  const stopResizing = (event: PointerEvent): void => {
    if (!dragging) return;
    dragging = false;
    if (resizer.hasPointerCapture(event.pointerId)) resizer.releasePointerCapture(event.pointerId);
    document.body.classList.remove('resizing-sidebar');
  };
  resizer.addEventListener('pointerup', stopResizing);
  resizer.addEventListener('pointercancel', stopResizing);
}

function setViewMode(message: HostMessage, ext: string): void {
  currentType = ext;
  currentFileSize = message.fileSize ?? 0;
  imageInfo = '';
  sheetCount = 0;
  viewZoom = 1;
  pdfRotation = 0;
  pdfCurrentPage = 1;
  pdfDoc = undefined;
  pageElement.style.setProperty('zoom', '1');

  pdfControlsElement.classList.toggle('hidden', ext !== 'pdf');
  sheetbarElement.classList.toggle('hidden', !isWorkbook(ext));
  document.body.classList.toggle('workbook-mode', isWorkbook(ext));
  sidebarElement.replaceChildren();
  sheetbarElement.replaceChildren();
  refreshSheetNav = undefined;
  updateUi();
}

function addSidebarTitle(text: string): void {
  const title = document.createElement('div');
  title.className = 'side-title';
  title.textContent = text;
  sidebarElement.appendChild(title);
}

function addNavItem(label: string, target: HTMLElement, level = 1): HTMLButtonElement {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'nav-item';
  if (level > 1) item.style.paddingLeft = `calc(var(--sp-1) + ${(level - 1) * 12}px)`;
  const text = document.createElement('span');
  text.textContent = label;
  item.appendChild(text);
  item.addEventListener('click', () => {
    sidebarElement.querySelectorAll('.nav-item').forEach((node) => node.classList.remove('active'));
    item.classList.add('active');
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  sidebarElement.appendChild(item);
  return item;
}

interface DocxOutlineEntry {
  label: string;
  target: HTMLElement;
  level: number;
}

const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function tocLabel(text: string): string {
  return text.replace(/[\s.·…]+\d+$/, '').trim();
}

function findAnchorTarget(anchor: string): HTMLElement | undefined {
  const ids = [anchor];
  try {
    ids.push(decodeURIComponent(anchor));
  } catch {
    // 非法 URI 编码时仍按原始锚点查找
  }
  for (const id of ids) {
    const element = document.getElementById(id);
    if (element && pageElement.contains(element)) return element.closest('p') ?? element;
  }
  return undefined;
}

function paragraphText(paragraph: Element): string {
  let text = '';
  const collect = (element: Element): void => {
    for (const child of Array.from(element.children)) {
      if (child.namespaceURI !== wordNamespace) continue;
      if (child.localName === 't') text += child.textContent ?? '';
      else if (child.localName === 'tab' || child.localName === 'br') text += ' ';
      else collect(child);
    }
  };
  collect(paragraph);
  return text;
}

function tocAnchor(paragraph: Element): string | undefined {
  const direct = paragraph
    .getElementsByTagNameNS(wordNamespace, 'hyperlink')[0]
    ?.getAttributeNS(wordNamespace, 'anchor');
  if (direct) return direct;

  const instructions = Array.from(paragraph.getElementsByTagNameNS(wordNamespace, 'instrText')).map(
    (node) => node.textContent ?? ''
  );
  const code =
    instructions.find((text) => /\bHYPERLINK\b/i.test(text)) ??
    instructions.find((text) => /\bPAGEREF\b/i.test(text));
  return code?.match(/\\l\s+"?([^\s"\\]+)/i)?.[1];
}

type OutlineKind = 'toc' | 'heading';

function parseStyleLevels(stylesXml: string, kind: OutlineKind): Map<string, number> {
  const styles = new DOMParser().parseFromString(stylesXml, 'application/xml');
  const pattern =
    kind === 'toc' ? /\b(?:toc|目录)\s*(\d+)\b/i : /\b(?:heading|标题)\s*(\d+)\b/i;
  const levels = new Map<string, number>();
  Array.from(styles.getElementsByTagNameNS(wordNamespace, 'style')).forEach((style) => {
    const id = style.getAttributeNS(wordNamespace, 'styleId');
    const name =
      style.getElementsByTagNameNS(wordNamespace, 'name')[0]?.getAttributeNS(wordNamespace, 'val') ??
      '';
    const match = pattern.exec(name);
    let level = match ? Number(match[1]) : 0;
    if (kind === 'heading' && !level) {
      const outline = style.getElementsByTagNameNS(wordNamespace, 'outlineLvl')[0];
      const value = outline?.getAttributeNS(wordNamespace, 'val');
      if (value !== null && value !== undefined) level = Number(value) + 1;
    }
    if (id && level > 0) levels.set(id, level);
  });
  return levels;
}

function styleIdOf(paragraph: Element): string {
  return (
    paragraph
      .getElementsByTagNameNS(wordNamespace, 'pStyle')[0]
      ?.getAttributeNS(wordNamespace, 'val') ?? ''
  );
}

function parseTocEntries(documentXml: Document, levels: Map<string, number>): DocxOutlineEntry[] {
  const entries: DocxOutlineEntry[] = [];
  let fieldDepth = 0;
  for (const paragraph of Array.from(documentXml.getElementsByTagNameNS(wordNamespace, 'p'))) {
    const instructions = Array.from(paragraph.getElementsByTagNameNS(wordNamespace, 'instrText')).map(
      (node) => node.textContent ?? ''
    );
    if (!instructions.some((text) => /\bTOC\b/i.test(text)) && fieldDepth === 0) continue;

    for (const field of Array.from(paragraph.getElementsByTagNameNS(wordNamespace, 'fldChar'))) {
      const type = field.getAttributeNS(wordNamespace, 'fldCharType');
      if (type === 'begin') fieldDepth += 1;
      else if (type === 'end') fieldDepth -= 1;
    }

    const anchor = tocAnchor(paragraph);
    const target = anchor ? findAnchorTarget(anchor) : undefined;
    const label = tocLabel(paragraphText(paragraph));
    if (target && label) entries.push({ label, target, level: levels.get(styleIdOf(paragraph)) ?? 1 });
    if (fieldDepth <= 0) break;
  }
  return entries;
}

function paragraphTextIndex(): Map<string, HTMLElement[]> {
  const index = new Map<string, HTMLElement[]>();
  pageElement.querySelectorAll('p').forEach((paragraph) => {
    const key = paragraph.innerText.replace(/\s+/g, '');
    if (!key) return;
    const list = index.get(key) ?? [];
    list.push(paragraph);
    index.set(key, list);
  });
  return index;
}

function findHeadingTarget(
  label: string,
  styleId: string,
  index: Map<string, HTMLElement[]>
): HTMLElement | undefined {
  const candidates = index.get(label.replace(/\s+/g, '')) ?? [];
  const escaped = styleId.replace(/[ .]+/g, '-').replace(/[&]+/g, 'and').toLowerCase();
  return candidates.find((element) => element.classList.contains(`docx_${escaped}`)) ?? candidates[0];
}

function parseHeadingEntries(documentXml: Document, levels: Map<string, number>): DocxOutlineEntry[] {
  if (levels.size === 0) return [];
  const index = paragraphTextIndex();
  const entries: DocxOutlineEntry[] = [];
  for (const paragraph of Array.from(documentXml.getElementsByTagNameNS(wordNamespace, 'p'))) {
    const styleId = styleIdOf(paragraph);
    const level = levels.get(styleId);
    const label = paragraphText(paragraph).trim();
    if (!level || !label) continue;
    const target = findHeadingTarget(label, styleId, index);
    if (target) entries.push({ label, target, level });
  }
  return entries;
}

async function parseDocxOutline(bytes: Uint8Array): Promise<DocxOutlineEntry[]> {
  const zip = await JSZip.loadAsync(bytes);
  const documentFile = zip.file('word/document.xml');
  if (!documentFile) return [];

  const stylesFile = zip.file('word/styles.xml');
  const stylesXml = stylesFile ? await stylesFile.async('string') : '';
  const documentXml = new DOMParser().parseFromString(
    await documentFile.async('string'),
    'application/xml'
  );
  const tocEntries = parseTocEntries(documentXml, parseStyleLevels(stylesXml, 'toc'));
  return tocEntries.length > 0
    ? tocEntries
    : parseHeadingEntries(documentXml, parseStyleLevels(stylesXml, 'heading'));
}

async function renderDocx(bytes: Uint8Array, renderToken: number): Promise<void> {
  await renderAsync(bytes, pageElement, undefined, {
    className: 'docx',
    inWrapper: true,
    breakPages: true,
    ignoreWidth: false,
    ignoreHeight: false,
    ignoreLastRenderedPageBreak: false,
    ignoreFonts: false,
    renderHeaders: true,
    renderFooters: true,
    experimental: true,
    useBase64URL: true
  });
  if (renderToken !== renderId) return;

  const outline = await parseDocxOutline(bytes);
  if (outline.length > 0) {
    addSidebarTitle('目录');
    outline.forEach((entry) => addNavItem(entry.label, entry.target, entry.level));
  }

  const sections = pageElement.querySelectorAll<HTMLElement>('.docx-wrapper > section.docx');
  if (sections.length > 0) {
    addSidebarTitle('页面');
    sections.forEach((section, index) => addNavItem(`第 ${index + 1} 页`, section));
  }
  sidebarElement.querySelector('.nav-item')?.classList.add('active');
  updateUi();
}

function buildSheetTable(rows: unknown[][], maxRows: number): HTMLElement {
  const panel = document.createElement('div');

  if (rows.length > maxRows) {
    const notice = document.createElement('div');
    notice.className = 'notice';
    notice.textContent = `表格共 ${rows.length} 行，仅显示前 ${maxRows} 行。`;
    panel.appendChild(notice);
  }

  const table = document.createElement('table');
  table.className = 'sheet-table';

  for (let r = 0; r < Math.min(rows.length, maxRows); r += 1) {
    const tr = document.createElement('tr');
    if (r === 0) tr.className = 'header-row';
    const row = rows[r] ?? [];
    for (let c = 0; c < row.length; c += 1) {
      const cell = document.createElement(r === 0 ? 'th' : 'td');
      const value = row[c];
      cell.textContent = value === null || value === undefined ? '' : String(value);
      tr.appendChild(cell);
    }
    table.appendChild(tr);
  }

  panel.appendChild(table);
  return panel;
}

function renderWorkbook(
  bytes: Uint8Array,
  maxRows: number,
  renderToken: number
): void {
  const workbook = XLSX.read(bytes, { type: 'array', cellDates: true });
  sheetCount = workbook.SheetNames.length;
  const container = document.createElement('div');
  container.className = 'sheet-container';
  pageElement.appendChild(container);

  const prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'sheet-nav';
  prev.textContent = '‹';
  prev.title = '上一组工作表';
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'sheet-nav';
  next.textContent = '›';
  next.title = '下一组工作表';
  sheetbarElement.append(prev, next);

  const updateSheetNav = (): void => {
    const max = Math.max(0, sheetbarElement.scrollWidth - sheetbarElement.clientWidth);
    prev.disabled = sheetbarElement.scrollLeft <= 1;
    next.disabled = sheetbarElement.scrollLeft >= max - 1;
  };
  refreshSheetNav = updateSheetNav;
  const scrollSheets = (direction: number): void => {
    sheetbarElement.scrollBy({ left: direction * 180, behavior: 'smooth' });
    window.setTimeout(updateSheetNav, 250);
  };
  prev.addEventListener('click', () => scrollSheets(-1));
  next.addEventListener('click', () => scrollSheets(1));
  sheetbarElement.addEventListener('scroll', updateSheetNav);

  const loaded = new Set<number>();
  const panels: HTMLElement[] = [];
  const buttons: HTMLButtonElement[] = [];

  const activate = (index: number): void => {
    buttons[index]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    for (let i = 0; i < panels.length; i += 1) {
      buttons[i].classList.toggle('active', i === index);
      panels[i].classList.toggle('active', i === index);
    }
    if (loaded.has(index)) return;

    const name = workbook.SheetNames[index];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], {
      header: 1,
      raw: false,
      defval: '',
      blankrows: false
    });
    if (renderToken === renderId) {
      panels[index].appendChild(buildSheetTable(rows, maxRows));
      loaded.add(index);
    }
  };

  workbook.SheetNames.forEach((name, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sheet-tab';
    button.textContent = name;
    button.addEventListener('click', () => activate(index));
    sheetbarElement.appendChild(button);
    buttons.push(button);

    const panel = document.createElement('div');
    panel.className = 'sheet-panel';
    container.appendChild(panel);
    panels.push(panel);
  });

  if (workbook.SheetNames.length > 0) activate(0);
  requestAnimationFrame(updateSheetNav);
  updateUi();
}

function renderText(bytes: Uint8Array): void {
  const pre = document.createElement('pre');
  pre.className = 'text-preview';
  pre.textContent = new TextDecoder('utf-8').decode(bytes);
  pageElement.appendChild(pre);
  updateUi();
}

function renderImage(base64: string, ext: string, filename: string): void {
  const mime = imageMime(ext);
  if (!mime) throw new Error(`不支持的图片格式：.${ext}`);
  const image = document.createElement('img');
  image.className = 'preview-image';
  image.src = `data:${mime};base64,${base64}`;
  image.alt = filename;
  image.addEventListener('load', () => {
    imageInfo = `${image.naturalWidth} × ${image.naturalHeight}`;
    updateUi();
  });
  pageElement.appendChild(image);
}

function goToPdfPage(page: number, smooth = true): void {
  if (!pdfDoc) return;
  pdfCurrentPage = Math.min(Math.max(page, 1), pdfDoc.numPages);
  const target = pageElement.querySelector<HTMLElement>(
    `.pdf-page-wrap[data-page="${pdfCurrentPage}"]`
  );
  target?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  updateUi();
}

async function drawPdfPages(renderToken: number): Promise<void> {
  if (!pdfDoc) return;
  pageElement.replaceChildren();
  const scale = pdfBaseScale * viewZoom;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  for (let number = 1; number <= pdfDoc.numPages; number += 1) {
    if (renderToken !== renderId) return;
    setStatus(`正在渲染 PDF 第 ${number} / ${pdfDoc.numPages} 页…`, 'info');

    const page = await pdfDoc.getPage(number);
    const viewport = page.getViewport({ scale, rotation: pdfRotation });
    const canvas = document.createElement('canvas');
    canvas.className = 'pdf-page';
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    const wrapper = document.createElement('div');
    wrapper.className = 'pdf-page-wrap';
    wrapper.dataset.page = String(number);
    wrapper.appendChild(canvas);
    pageElement.appendChild(wrapper);

    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法创建 canvas 上下文');
    context.scale(dpr, dpr);
    await page.render({ canvasContext: context, viewport }).promise;
    page.cleanup();
  }

  updateUi();
  goToPdfPage(pdfCurrentPage, false);
  if (renderToken === renderId) setStatus('', 'hidden');
}

async function drawPdfThumbnails(renderToken: number): Promise<void> {
  if (!pdfDoc) return;
  sidebarElement.replaceChildren();
  addSidebarTitle('页面缩略图');

  for (let number = 1; number <= pdfDoc.numPages; number += 1) {
    if (renderToken !== renderId) return;
    const page = await pdfDoc.getPage(number);
    const viewport = page.getViewport({ scale: 0.16, rotation: pdfRotation });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);

    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法创建缩略图画布');
    await page.render({ canvasContext: context, viewport }).promise;
    page.cleanup();

    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'nav-item';
    item.appendChild(canvas);
    const label = document.createElement('span');
    label.textContent = String(number);
    item.appendChild(label);
    item.addEventListener('click', () => goToPdfPage(number));
    sidebarElement.appendChild(item);
  }

  updateUi();
}

async function renderPdf(
  bytes: Uint8Array,
  message: HostMessage,
  renderToken: number
): Promise<void> {
  if (message.workerUri) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = message.workerUri;
  }

  pdfDoc = await pdfjsLib.getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: true,
    standardFontDataUrl: message.standardFontsUri
  }).promise;

  pdfBaseScale = message.pdfScale && message.pdfScale > 0 ? message.pdfScale : 0.85;
  await Promise.all([drawPdfPages(renderToken), drawPdfThumbnails(renderToken)]);
}

function setZoom(next: number): void {
  viewZoom = Math.min(Math.max(next, 0.4), 3);
  if (currentType === 'pdf') {
    void drawPdfPages(renderId);
  } else {
    pageElement.style.setProperty('zoom', String(viewZoom));
  }
  updateUi();
}

async function fitWidth(): Promise<void> {
  if (currentType !== 'pdf' || !pdfDoc) return;
  const page = await pdfDoc.getPage(1);
  const width = page.getViewport({ scale: pdfBaseScale, rotation: pdfRotation }).width;
  setZoom((pageElement.clientWidth - 48) / width);
}

function rotatePage(): void {
  if (currentType !== 'pdf') return;
  pdfRotation = (pdfRotation + 90) % 360;
  void drawPdfPages(renderId);
  void drawPdfThumbnails(renderId);
}

async function render(message: HostMessage): Promise<void> {
  const renderToken = ++renderId;
  const filename = message.filename ?? '';
  const ext = getExtension(filename);

  fileNameElement.textContent = filename;
  fileNameElement.title = filename;
  setViewMode(message, ext);
  setStatus('正在渲染…', 'info');

  const base64 = message.base64 ?? '';

  try {
    if (ext === 'doc' || ext === 'xls') {
      setStatus(`.${ext} 是旧版格式，暂不支持解析。请点击「用外部程序打开」查看。`, 'error');
      return;
    }

    const bytes = base64ToBytes(base64);

    if (ext === 'docx') {
      await renderDocx(bytes, renderToken);
    } else if (isWorkbook(ext)) {
      renderWorkbook(bytes, Math.max(1, message.maxTableRows ?? 1000), renderToken);
    } else if (ext === 'pdf') {
      await renderPdf(bytes, message, renderToken);
    } else if (ext === 'txt') {
      renderText(bytes);
    } else if (imageMime(ext)) {
      renderImage(base64, ext, filename);
    } else {
      throw new Error(`暂不支持预览 .${ext || '无扩展名'} 文件。`);
    }

    if (renderToken === renderId) setStatus('', 'hidden');
  } catch (error) {
    if (renderToken !== renderId) return;
    console.error(error);
    clearPage();
    setStatus(`渲染失败：${error instanceof Error ? error.message : String(error)}`, 'error');
  }
}

window.addEventListener('resize', () => refreshSheetNav?.());

const actionHandlers: Record<string, () => void> = {
  openExternally: () => vscode.postMessage({ type: 'openExternally' }),
  print: () => window.print(),
  revealFile: () => vscode.postMessage({ type: 'revealFile' }),
  downloadFile: () => vscode.postMessage({ type: 'downloadFile' }),
  reload: () => vscode.postMessage({ type: 'reload' }),
  toggleSidebar: () => {
    sidebarHiddenByUser = !sidebarHiddenByUser;
    updateUi();
  }
};

document.querySelectorAll<HTMLButtonElement>('#view-actions button[data-action]').forEach((button) => {
  button.addEventListener('click', () => actionHandlers[button.dataset.action ?? '']?.());
});

document.getElementById('pdf-prev')?.addEventListener('click', () => goToPdfPage(pdfCurrentPage - 1));
document.getElementById('pdf-next')?.addEventListener('click', () => goToPdfPage(pdfCurrentPage + 1));
document.getElementById('zoom-in')?.addEventListener('click', () => setZoom(viewZoom * 1.2));
document.getElementById('zoom-out')?.addEventListener('click', () => setZoom(viewZoom / 1.2));
document.getElementById('fit-width')?.addEventListener('click', () => void fitWidth());
document.getElementById('rotate-page')?.addEventListener('click', rotatePage);

pageElement.addEventListener('scroll', () => {
  if (currentType !== 'pdf' || !pdfDoc || pdfScrollFrame) return;
  pdfScrollFrame = requestAnimationFrame(() => {
    pdfScrollFrame = 0;
    const top = pageElement.scrollTop + 48;
    let active = 1;
    pageElement.querySelectorAll<HTMLElement>('.pdf-page-wrap').forEach((wrapper) => {
      if (wrapper.offsetTop <= top) active = Number(wrapper.dataset.page) || 1;
    });
    if (active !== pdfCurrentPage) {
      pdfCurrentPage = active;
      updateUi();
    }
  });
});

window.addEventListener('message', (event: MessageEvent) => {
  const message = event.data as HostMessage;
  switch (message?.type) {
    case 'render':
      void render(message);
      break;
    case 'busy':
      setStatus(message.message ?? '正在加载…', 'info');
      break;
    case 'error':
      renderId += 1;
      clearPage();
      setStatus(message.message ?? '未知错误', 'error');
      break;
    case 'print':
      window.print();
      break;
    case 'toolbar':
      document.getElementById('commandbar')?.classList.toggle('hidden', message.visible === false);
      break;
    default:
      break;
  }
});

setupSidebarResizer();
vscode.postMessage({ type: 'ready' });
