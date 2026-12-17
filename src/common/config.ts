import * as vscode from 'vscode';
import { CONFIG_SECTION, resolveSettings, type ExtensionSettings } from './settings';

/** Reads the current extension settings with validated defaults. */
export function getSettings(): ExtensionSettings {
	const configuration = vscode.workspace.getConfiguration(CONFIG_SECTION);
	return resolveSettings((key) => configuration.get(key));
}

/** Subscribes to changes that affect `codeTimeTracker` settings. */
export function onDidChangeSettings(listener: (settings: ExtensionSettings) => void): vscode.Disposable {
	return vscode.workspace.onDidChangeConfiguration((event) => {
		if (event.affectsConfiguration(CONFIG_SECTION)) {
			listener(getSettings());
		}
	});
}
