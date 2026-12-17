import * as vscode from 'vscode';
import { createLogger } from './common/logger';

export const SHOW_LOG_COMMAND = 'code-time-tracker-vscode.showLog';
export const OUTPUT_CHANNEL_NAME = 'Code Time Tracker';

export function activate(context: vscode.ExtensionContext): void {
	const outputChannel = vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME, { log: true });
	const logger = createLogger(outputChannel);
	context.subscriptions.push(outputChannel);
	context.subscriptions.push(
		vscode.commands.registerCommand(SHOW_LOG_COMMAND, () => {
			outputChannel.show(true);
		}),
	);
	logger.info(`Code Time Tracker extension activated (VS Code ${vscode.version})`);
}

export function deactivate(): void {
	// P2 adds the tracking flush here; keep deactivation synchronous and fast.
}
