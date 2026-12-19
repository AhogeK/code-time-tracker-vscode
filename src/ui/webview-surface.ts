import * as vscode from 'vscode';

/** Minimal disposable shape shared by the panel controller and the VS Code adapter. */
export interface DisposableLike {
	dispose(): void;
}

/** Host-independent webview surface used by a panel controller (adapter over `vscode.WebviewPanel`). */
export interface PanelSurface<TMessage> {
	readonly cspSource: string;
	readonly scriptUri: string;
	readonly styleUri: string;
	setHtml(html: string): void;
	postMessage(message: TMessage): void;
	onDidReceiveMessage(listener: (raw: unknown) => void): DisposableLike;
	onDidDispose(listener: () => void): DisposableLike;
	reveal(): void;
	dispose(): void;
}

/** Adapts a real VS Code webview panel to `PanelSurface<TMessage>`. */
export function createVscodePanelSurface<TMessage>(
	panel: vscode.WebviewPanel,
	scriptResource: vscode.Uri,
	styleResource: vscode.Uri,
): PanelSurface<TMessage> {
	return {
		cspSource: panel.webview.cspSource,
		scriptUri: panel.webview.asWebviewUri(scriptResource).toString(),
		styleUri: panel.webview.asWebviewUri(styleResource).toString(),
		setHtml: (html) => {
			panel.webview.html = html;
		},
		postMessage: (message) => {
			void Promise.resolve(panel.webview.postMessage(message)).catch(() => undefined);
		},
		onDidReceiveMessage: (listener) => panel.webview.onDidReceiveMessage(listener),
		onDidDispose: (listener) => panel.onDidDispose(listener),
		reveal: () => panel.reveal(),
		dispose: () => {
			panel.dispose();
		},
	};
}
