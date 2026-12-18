import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { Logger } from '../common/logger';
import { isValidLocalDate } from '../import-export/format';
import type { DataTransferService } from '../import-export/service';
import type { PublicFailure } from './public-errors';
import {
	createDataTransferFlows,
	type DataTransferFlows,
	type ExportScopeChoice,
} from './data-transfer';

interface ScopePickItem extends vscode.QuickPickItem {
	readonly scope: ExportScopeChoice;
}

export function validateDateInput(input: string): string | undefined {
	return isValidLocalDate(input.trim()) ? undefined : 'Enter a valid date as YYYY-MM-DD.';
}

export function buildSaveDialogOptions(
	defaultFileName: string,
	homeDir: string = os.homedir(),
): vscode.SaveDialogOptions {
	return {
		defaultUri: vscode.Uri.file(path.join(homeDir, defaultFileName)),
		filters: { 'JSON files': ['json'] },
		saveLabel: 'Export',
		title: 'Export Code Time Tracker data',
	};
}

export function buildOpenDialogOptions(): vscode.OpenDialogOptions {
	return {
		canSelectMany: false,
		canSelectFolders: false,
		canSelectFiles: true,
		filters: { 'JSON files': ['json'] },
		openLabel: 'Import',
		title: 'Import Code Time Tracker data',
	};
}

export interface VscodeDataTransferOptions {
	readonly service: DataTransferService;
	readonly refresh: () => Promise<PublicFailure | undefined>;
	readonly logger?: Pick<Logger, 'warn'>;
}

export function createVscodeDataTransferFlows(options: VscodeDataTransferOptions): DataTransferFlows {
	const showInfo = (message: string): void => {
		void vscode.window.showInformationMessage(message);
	};
	const showError = (message: string): void => {
		void vscode.window.showErrorMessage(message);
	};
	return createDataTransferFlows({
		service: options.service,
		logger: options.logger,
		showInfo,
		showError,
		refresh: options.refresh,
		pickScope: async () => {
			const items: ScopePickItem[] = [
				{ label: 'All sessions', description: 'Export every active session', scope: 'all' },
				{ label: 'Date range (inclusive)…', description: 'Choose start and end dates', scope: 'range' },
			];
			const selected = await vscode.window.showQuickPick(items, {
				placeHolder: 'Code Time Tracker export scope',
			});
			return selected?.scope;
		},
		inputDate: async (prompt, placeHolder, value) =>
			vscode.window.showInputBox({
				prompt,
				placeHolder,
				value,
				validateInput: (input) => validateDateInput(input),
			}),
		showSaveDialog: async (defaultFileName) => {
			const uri = await vscode.window.showSaveDialog(buildSaveDialogOptions(defaultFileName));
			return uri?.fsPath;
		},
		showOpenDialog: async () => {
			const uris = await vscode.window.showOpenDialog(buildOpenDialogOptions());
			return uris?.[0]?.fsPath;
		},
		withProgress: async (title, task) =>
			vscode.window.withProgress(
				{ location: vscode.ProgressLocation.Notification, title, cancellable: false },
				() => task(),
			),
	});
}
