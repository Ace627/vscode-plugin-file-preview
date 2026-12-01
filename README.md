# 文件预览

在 CodeBuddy IDE / VS Code 内只读预览 docx、xlsx、pdf、纯文本与常见图片格式，文件被外部程序修改后自动刷新。

## 安装

```bash
pnpm install
pnpm run build
pnpm run package   # 产出 dist/vscode-plugin-file-preview-0.0.1.vsix
```

扩展面板右上角 `...` → **从 VSIX 安装** → 选择 `dist/` 下的 `.vsix` → 重载窗口。

## 支持格式

- Word：`.docx`（`.doc` 为旧格式，仅提示用系统程序打开）
- Excel：`.xlsx` / `.xlsm` / `.xlsb`（`.xls` 为旧格式，仅提示用系统程序打开）
- PDF：`.pdf`（pdf.js 内嵌渲染，逐页显示）
- Markdown：`.md` / `.markdown` / `.mdown` 走 IDE 默认 Markdown 预览，不经本扩展
- 图片：`.png` / `.jpg` / `.jpeg` / `.gif` / `.webp` / `.bmp` / `.ico` / `.avif` / `.svg`
- 文本：`.txt`

## 功能

- 双击上述文件默认使用「文件预览」打开
- 通用布局：顶部命令栏显示「文件名 + 后缀」，右侧提供外部打开、打印、资源管理器显示、下载、刷新、侧栏切换图标；PDF 额外显示页码与缩放控件
- 左侧按类型导航、底部工作表栏与状态栏
- 文件被外部修改后预览自动重新渲染（500ms 防抖）
- PDF 使用看图式查看器：左侧页面缩略图、页码翻页、缩放/适合宽度/旋转、下载与打印
- xlsx 使用底部 Excel 式工作表标签切换，超过行数上限时截断并提示
- 超大文件、不支持的格式、损坏文件给出明确提示，不崩溃

## 配置

| 配置项 | 默认值 | 说明 |
|---|---|---|
| `filePreview.autoRefresh` | `true` | 文件被外部修改后自动刷新预览 |
| `filePreview.maxFileSizeMB` | `30` | 超过该体积（MB）不自动渲染，避免 webview 卡死 |
| `filePreview.showBanner` | `true` | 是否显示顶部提示条与按钮 |
| `filePreview.hideBreadcrumbs` | `true` | 预览显示时临时隐藏 VS Code 面包屑路径行，关闭预览后恢复 |
| `filePreview.maxTableRows` | `1000` | xlsx 每个工作表最多展示的行数 |
| `filePreview.pdfScale` | `0.85` | PDF 查看器 100% 对应的页面缩放比例，越大越清晰但占用内存越多 |

## 开发

```bash
pnpm run watch     # 增量构建
pnpm run check     # tsc 类型检查
```

构建产出一律输出到 `dist/`：`dist/extension.js`（扩展端）与 `dist/media/`（webview 端，含 pdf.js worker 与字体资源）。

## 已知限制

- docx 的分栏、文本框、SmartArt、域代码还原度有限，可能与 Word 中略有差异
- xlsx 不还原合并单元格、条件格式与图表，按文本展示单元格值（默认每表最多 1000 行）
- PDF 按图片渲染，不能直接选中文字；特别大的文档建议调低 `filePreview.pdfScale` 或用系统程序打开
- 文档依赖系统已安装字体，缺失时自动回退
- 本扩展不修改文件，所有编辑均由外部程序完成
