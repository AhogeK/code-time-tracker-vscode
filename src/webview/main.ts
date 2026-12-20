import './styles.css';
import { parseExtensionMessage, type ExtensionToWebviewMessage } from './protocol';
import { createApp, renderError, renderLoading, renderSnapshot, type AppHandles } from './render';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const vscodeApi = acquireVsCodeApi();
let app: AppHandles | undefined;

function requestRefresh(): void {
	vscodeApi.postMessage({ type: 'refresh' });
}

function requestFilter(projectName: string | null): void {
	vscodeApi.postMessage({ type: 'filter', projectName });
}

function retry(): void {
	app?.refreshButton.focus();
	requestRefresh();
}

interface LastSnapshot {
	readonly snapshot: Parameters<typeof renderSnapshot>[1];
	readonly generatedAtMs: number;
	readonly projectName: string | null;
}

let lastSnapshot: LastSnapshot | undefined;

function applyMessage(message: ExtensionToWebviewMessage): void {
	if (app === undefined) {
		return;
	}
	switch (message.type) {
		case 'loading':
			lastSnapshot = undefined;
			renderLoading(app);
			break;
		case 'snapshot':
			lastSnapshot = {
				snapshot: message.snapshot,
				generatedAtMs: message.generatedAtMs,
				projectName: message.projectName,
			};
			renderSnapshot(app, message.snapshot, message.generatedAtMs, message.projectName);
			break;
		case 'error':
			lastSnapshot = undefined;
			renderError(app, message.code, message.message, retry);
			break;
	}
}

window.addEventListener('message', (event: MessageEvent) => {
	const message = parseExtensionMessage(event.data);
	if (message !== null) {
		applyMessage(message);
	}
});

const statusNode = document.getElementById('status');
const contentNode = document.getElementById('content');
if (statusNode !== null && contentNode !== null) {
	app = createApp(statusNode, contentNode, requestRefresh, requestFilter);
	renderLoading(app);
	const appRoot = app;
	// Canvas charts cannot follow CSS variables: repaint when VS Code switches the theme kind
	// (the body class flips between vscode-light / vscode-dark / vscode-high-contrast).
	new MutationObserver(() => {
		if (lastSnapshot !== undefined) {
			renderSnapshot(appRoot, lastSnapshot.snapshot, lastSnapshot.generatedAtMs, lastSnapshot.projectName);
		}
	}).observe(document.body, { attributes: true, attributeFilter: ['class'] });
}
vscodeApi.postMessage({ type: 'ready' });
