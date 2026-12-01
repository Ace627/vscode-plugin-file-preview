import * as path from 'path';
import * as vscode from 'vscode';
import { buildHtml } from './html';

export class PreviewDocument implements vscode.CustomDocument {
  public constructor(public readonly uri: vscode.Uri) {}

  public dispose(): void {
    // 只读文档，无需清理资源
  }
}

export class PreviewEditor {
  private readonly disposables: vscode.Disposable[] = [];
  private watcher?: vscode.FileSystemWatcher;
  private reloadTimer?: ReturnType<typeof setTimeout>;
  private disposed = false;

  public constructor(
    private readonly context: vscode.ExtensionContext,
    public readonly document: PreviewDocument,
    public readonly panel: vscode.WebviewPanel
  ) {}

  public get disposedFlag(): boolean {
    return this.disposed;
  }

  public setup(): void {
    const { webview } = this.panel;
    const config = vscode.workspace.getConfiguration('filePreview', this.document.uri);

    webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'media')]
    };

    webview.html = buildHtml(
      webview,
      this.context.extensionUri,
      config.get<boolean>('showBanner', true)
    );

    this.disposables.push(
      webview.onDidReceiveMessage((message: unknown) => {
        void this.onMessage(message);
      }),
      this.panel.onDidDispose(() => this.dispose())
    );

    this.startWatching(config.get<boolean>('autoRefresh', true));
  }

  private async onMessage(message: unknown): Promise<void> {
    const type = (message as { type?: string } | undefined)?.type;
    switch (type) {
      case 'ready':
      case 'reload':
        await this.pushContent();
        break;
      case 'openExternally':
        await this.openExternally();
        break;
      case 'revealFile':
        await vscode.commands.executeCommand('revealFileInOS', this.document.uri);
        break;
      case 'downloadFile': {
        const target = await vscode.window.showSaveDialog({
          defaultUri: this.document.uri,
          filters: { '所有文件': ['*'] }
        });
        if (!target) return;
        try {
          await vscode.workspace.fs.copy(this.document.uri, target, { overwrite: true });
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          void vscode.window.showErrorMessage(`保存文件失败：${detail}`);
        }
        break;
      }
      default:
        break;
    }
  }

  public async openExternally(): Promise<void> {
    await vscode.env.openExternal(this.document.uri);
  }

  public print(): void {
    if (!this.disposed) void this.panel.webview.postMessage({ type: 'print' });
  }

  public async pushContent(): Promise<void> {
    if (this.disposed) return;

    const { webview } = this.panel;
    const config = vscode.workspace.getConfiguration('filePreview', this.document.uri);
    const maxMb = config.get<number>('maxFileSizeMB', 30);

    try {
      const stat = await vscode.workspace.fs.stat(this.document.uri);
      const sizeMb = stat.size / (1024 * 1024);

      if (sizeMb > maxMb) {
        void webview.postMessage({
          type: 'error',
          message:
            `文件约 ${sizeMb.toFixed(1)} MB，超过预览上限 ${maxMb} MB。\n` +
            '请点击「用系统程序打开」，或调高设置 filePreview.maxFileSizeMB 后重新加载。'
        });
        return;
      }

      void webview.postMessage({ type: 'busy', message: '正在读取文件…' });
      const data = await vscode.workspace.fs.readFile(this.document.uri);
      if (this.disposed) return;

      const mediaRoot = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'media');
      void webview.postMessage({
        type: 'render',
        filename: path.basename(this.document.uri.fsPath),
        fileSize: stat.size,
        base64: Buffer.from(data).toString('base64'),
        workerUri: webview
          .asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'pdf.worker.min.js'))
          .toString(),
        standardFontsUri: `${webview
          .asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'standard_fonts'))
          .toString()}/`,
        maxTableRows: config.get<number>('maxTableRows', 1000),
        pdfScale: config.get<number>('pdfScale', 0.85)
      });
    } catch (error) {
      if (this.disposed) return;
      const message = error instanceof Error ? error.message : String(error);
      void webview.postMessage({ type: 'error', message: `读取文件失败：${message}` });
    }
  }

  private startWatching(enabled: boolean): void {
    if (!enabled || this.disposed) return;

    const dir = path.dirname(this.document.uri.fsPath);
    const file = path.basename(this.document.uri.fsPath);
    this.watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(dir, file)
    );

    const schedule = () => this.scheduleReload();
    this.disposables.push(
      this.watcher,
      this.watcher.onDidChange(schedule),
      this.watcher.onDidCreate(schedule)
    );
  }

  private scheduleReload(): void {
    if (this.disposed) return;
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => {
      this.reloadTimer = undefined;
      void this.pushContent();
    }, 500);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.reloadTimer) clearTimeout(this.reloadTimer);

    while (this.disposables.length > 0) {
      try {
        this.disposables.pop()?.dispose();
      } catch {
        // 忽略释放异常
      }
    }
  }
}

export class FilePreviewProvider
  implements vscode.CustomReadonlyEditorProvider<PreviewDocument>, vscode.Disposable
{
  public static readonly viewType = 'filePreview.editor';

  private readonly editors = new Set<PreviewEditor>();
  private readonly disposables: vscode.Disposable[] = [];
  private activeEditor?: PreviewEditor;
  private visiblePreviewCount = 0;
  private breadcrumbSequence: Promise<void> = Promise.resolve();
  private breadcrumbSnapshot?: {
    value: boolean;
    target: vscode.ConfigurationTarget;
    resource: string;
  };

  public constructor(private readonly context: vscode.ExtensionContext) {
    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        // 切到普通文本编辑器（md 等默认格式）时恢复面包屑
        if (editor) {
          this.queueBreadcrumb(() => this.restoreBreadcrumbs());
        }
      })
    );
    // 插件重载时恢复上次会话遗留的隐藏状态
    this.queueBreadcrumb(() => this.restoreBreadcrumbs());
  }

  private getBreadcrumbSnapshot() {
    return (
      this.breadcrumbSnapshot ??
      this.context.workspaceState.get<{
        value: boolean;
        target: vscode.ConfigurationTarget;
        resource: string;
      }>('filePreview.breadcrumbSnapshot')
    );
  }

  private async hideBreadcrumbs(resource: vscode.Uri): Promise<void> {
    const config = vscode.workspace.getConfiguration(undefined, resource);
    if (!config.get<boolean>('filePreview.hideBreadcrumbs', true)) return;
    if (this.getBreadcrumbSnapshot()) return;

    const inspected = config.inspect<boolean>('breadcrumbs.enabled');
    let target = vscode.ConfigurationTarget.Global;
    let value = true;
    if (inspected?.workspaceFolderValue !== undefined) {
      target = vscode.ConfigurationTarget.WorkspaceFolder;
      value = inspected.workspaceFolderValue;
    } else if (inspected?.workspaceValue !== undefined) {
      target = vscode.ConfigurationTarget.Workspace;
      value = inspected.workspaceValue;
    } else if (inspected?.globalValue !== undefined) {
      value = inspected.globalValue;
    }

    this.breadcrumbSnapshot = { value, target, resource: resource.toString() };
    try {
      await this.context.workspaceState.update(
        'filePreview.breadcrumbSnapshot',
        this.breadcrumbSnapshot
      );
      await config.update('breadcrumbs.enabled', false, target);
    } catch {
      this.breadcrumbSnapshot = undefined;
    }
  }

  private async restoreBreadcrumbs(): Promise<void> {
    if (this.visiblePreviewCount > 0) return;

    const snapshot = this.getBreadcrumbSnapshot();
    this.breadcrumbSnapshot = undefined;
    await this.context.workspaceState.update('filePreview.breadcrumbSnapshot', undefined);

    // 有快照就恢复原值；没有快照（例如跨工作区遗留的全局 false）则强制打开，
    // 保证 md 等默认编辑器始终能看到面包屑。
    const value = snapshot?.value ?? true;
    const target = snapshot?.target ?? vscode.ConfigurationTarget.Global;
    const resource = snapshot ? vscode.Uri.parse(snapshot.resource) : undefined;
    try {
      await vscode.workspace
        .getConfiguration(undefined, resource)
        .update('breadcrumbs.enabled', value, target);
    } catch {
      // 用户可能已卸载工作区，忽略恢复失败
    }
  }

  private onPreviewHidden(): void {
    this.visiblePreviewCount = Math.max(0, this.visiblePreviewCount - 1);
    if (this.visiblePreviewCount === 0) this.queueBreadcrumb(() => this.restoreBreadcrumbs());
  }

  private queueBreadcrumb(task: () => Promise<void>): void {
    this.breadcrumbSequence = this.breadcrumbSequence.then(task).catch(() => undefined);
  }

  public openCustomDocument(uri: vscode.Uri): PreviewDocument {
    return new PreviewDocument(uri);
  }

  public resolveCustomEditor(
    document: PreviewDocument,
    webviewPanel: vscode.WebviewPanel
  ): void {
    const editor = new PreviewEditor(this.context, document, webviewPanel);
    this.editors.add(editor);
    this.activeEditor = editor;

    let panelVisible = false;
    webviewPanel.onDidChangeViewState(() => {
      const visible = webviewPanel.visible && !editor.disposedFlag;
      if (visible !== panelVisible) {
        panelVisible = visible;
        if (visible) {
          this.visiblePreviewCount += 1;
          this.queueBreadcrumb(() => this.hideBreadcrumbs(document.uri));
        } else {
          this.onPreviewHidden();
        }
      }
      if (visible) this.activeEditor = editor;
    });

    webviewPanel.onDidDispose(() => {
      if (panelVisible) {
        panelVisible = false;
        this.onPreviewHidden();
      }
      this.editors.delete(editor);
      if (this.activeEditor === editor) {
        this.activeEditor = undefined;
      }
    });

    if (webviewPanel.visible) {
      panelVisible = true;
      this.visiblePreviewCount += 1;
      this.queueBreadcrumb(() => this.hideBreadcrumbs(document.uri));
    }

    editor.setup();
  }

  private getActiveEditor(): PreviewEditor | undefined {
    if (this.activeEditor && !this.activeEditor.disposedFlag) return this.activeEditor;

    let last: PreviewEditor | undefined;
    for (const editor of this.editors) {
      if (!editor.disposedFlag) last = editor;
    }
    this.activeEditor = last;
    return last;
  }

  public async openActiveExternally(): Promise<void> {
    const editor = this.getActiveEditor();
    if (!editor) {
      void vscode.window.showInformationMessage('当前没有打开的文件预览。');
      return;
    }
    await editor.openExternally();
  }

  public async refreshActive(): Promise<void> {
    const editor = this.getActiveEditor();
    if (!editor) {
      void vscode.window.showInformationMessage('当前没有打开的文件预览。');
      return;
    }
    await editor.pushContent();
  }

  public printActive(): void {
    this.getActiveEditor()?.print();
  }

  public dispose(): void {
    for (const editor of this.editors) {
      editor.dispose();
    }
    this.editors.clear();
    this.activeEditor = undefined;
    this.visiblePreviewCount = 0;
    this.queueBreadcrumb(() => this.restoreBreadcrumbs());
    while (this.disposables.length > 0) {
      try {
        this.disposables.pop()?.dispose();
      } catch {
        // 忽略释放异常
      }
    }
  }
}
