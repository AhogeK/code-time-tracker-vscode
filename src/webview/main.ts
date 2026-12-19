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

function applyMessage(message: ExtensionToWebviewMessage): void {
	if (app === undefined) {
		return;
	}
	switch (message.type) {
		case 'loading':
			renderLoading(app);
			break;
		case 'snapshot':
			renderSnapshot(app, message.snapshot, message.generatedAtMs, message.projectName);
			break;
		case 'error':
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
}
vscodeApi.postMessage({ type: 'ready' });
