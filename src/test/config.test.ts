import * as assert from 'assert';
import * as vscode from 'vscode';
import { getSettings, onDidChangeSettings } from '../common/config';
import { DEFAULT_SETTINGS, type ExtensionSettings } from '../common/settings';

suite('Configuration contract', () => {
	test('should expose contributed defaults from package.json in the host', () => {
		assert.deepStrictEqual(getSettings(), DEFAULT_SETTINGS);
	});

	test('should emit resolved settings when configuration changes and restore afterwards', async () => {
		const configuration = vscode.workspace.getConfiguration('codeTimeTracker');
		// tsconfig targets ES2022, whose lib does not declare Promise.withResolvers.
		let subscription: vscode.Disposable | undefined;
		const changed = new Promise<ExtensionSettings>((resolve) => {
			subscription = onDidChangeSettings((settings) => {
				if (settings.idleThresholdSeconds === 120) {
					resolve(settings);
				}
			});
		});
		try {
			await configuration.update('tracking.idleThresholdSeconds', 120, vscode.ConfigurationTarget.Global);
			const settings = await changed;
			assert.strictEqual(settings.idleThresholdSeconds, 120);
			assert.strictEqual(getSettings().idleThresholdSeconds, 120);
		} finally {
			subscription?.dispose();
			await configuration.update('tracking.idleThresholdSeconds', undefined, vscode.ConfigurationTarget.Global);
		}
	});
});
