import * as vscode from 'vscode';
import { FilePreviewProvider } from './previewProvider';

export function activate(context: vscode.ExtensionContext): void {
  const provider = new FilePreviewProvider(context);

  context.subscriptions.push(
    provider,
    vscode.window.registerCustomEditorProvider(FilePreviewProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: false
    }),
    vscode.commands.registerCommand('filePreview.openExternally', () => provider.openActiveExternally()),
    vscode.commands.registerCommand('filePreview.refresh', () => provider.refreshActive()),
    vscode.commands.registerCommand('filePreview.print', () => provider.printActive())
  );
}

export function deactivate(): void {
  // 由 context.subscriptions 统一释放
}
