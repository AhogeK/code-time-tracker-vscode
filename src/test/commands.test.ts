import * as assert from 'assert';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import * as vscode from 'vscode';
import { AppError } from '../common/errors';
import { DEFAULT_SETTINGS, type ExtensionSettings } from '../common/settings';
import {
	BIND_API_KEY_COMMAND,
	CONTRIBUTED_COMMAND_IDS,
	COPY_DIAGNOSTICS_COMMAND,
	EXPORT_DATA_COMMAND,
	IMPORT_DATA_COMMAND,
	OPEN_SETTINGS_COMMAND,
	REFRESH_STATISTICS_COMMAND,
	SETTINGS_QUERY,
	SHOW_LOG_COMMAND,
	SHOW_STATISTICS_COMMAND,
	SHOW_SYNC_STATUS_COMMAND,
	STATUS_BAR_MENU_COMMAND,
	SYNC_NOW_COMMAND,
	TEST_CONNECTION_COMMAND,
	UNBIND_API_KEY_COMMAND,
	buildStatusBarMenuItems,
	openExtensionSettings,
	registerCommands,
	resolveMenuAction,
	runStatusBarMenu,
	updateWindowSetting,
	type SettingWriter,
	type StatusBarMenuDeps,
	type StatusBarMenuItem,
	type WindowSettingKey,
} from '../ui/commands';

function settings(patch: Partial<ExtensionSettings> = {}): ExtensionSettings {
	return { ...DEFAULT_SETTINGS, ...patch };
}

suite('Commands and status bar menu', () => {
	test('should keep contributed command ids matching package.json in order', () => {
		const manifestPath = resolve(__dirname, '..', '..', 'package.json');
		const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
			contributes: { commands: { command: string; title: string }[] };
		};
		const ids = manifest.contributes.commands.map((entry) => entry.command);
		assert.deepStrictEqual(ids, [...CONTRIBUTED_COMMAND_IDS]);
		assert.deepStrictEqual(
			manifest.contributes.commands.map((entry) => entry.title),
			[
				'Code Time Tracker: Show Log',
				'Code Time Tracker: Show Statistics',
				'Code Time Tracker: Refresh Statistics',
				'Code Time Tracker: Open Settings',
				'Code Time Tracker: Open Status Bar Menu',
				'Code Time Tracker: Export Data',
				'Code Time Tracker: Import Data',
				'Code Time Tracker: Bind API Key',
				'Code Time Tracker: Test Sync Connection',
				'Code Time Tracker: Unbind API Key',
				'Code Time Tracker: Sync Now',
				'Code Time Tracker: Show Sync Status',
				'Code Time Tracker: Copy Diagnostics',
			],
		);
	});

	test('should render explicit check markers for the selected period and toggle', () => {
		const items = buildStatusBarMenuItems(settings({ statusBarPeriod: 'thisWeek', statusBarCurrentProjectOnly: true }));
		const byId = (id: string): StatusBarMenuItem => {
			const item = items.find((entry) => entry.id === id);
			assert.ok(item !== undefined, id);
			return item;
		};
		assert.strictEqual(byId('period:thisWeek').label, '$(check) This Week');
		assert.strictEqual(byId('period:thisWeek').description, 'Current period');
		assert.strictEqual(byId('period:today').label, '$(circle-small-filled) Today');
		assert.strictEqual(byId('period:today').description, undefined);
		assert.strictEqual(byId('toggle:currentProjectOnly').label, '$(check) Current Project Only');
		assert.strictEqual(byId('toggle:currentProjectOnly').description, 'On');
		assert.strictEqual(byId('separator').kind, vscode.QuickPickItemKind.Separator);
		assert.strictEqual(byId('separator').action, undefined);
		assert.deepStrictEqual(
			items.filter((item) => item.action !== undefined && item.id.startsWith('action:')).map((item) => item.label),
			[
				'Refresh',
				'Show Statistics',
				'Export Data',
				'Import Data',
				'Sync Now',
				'Sync Status',
				'Open Settings',
				'Show Log',
				'Copy Diagnostics',
			],
		);

		const off = buildStatusBarMenuItems(settings({ statusBarPeriod: 'total', statusBarCurrentProjectOnly: false }));
		assert.strictEqual(off.find((entry) => entry.id === 'period:total')?.label, '$(check) Total');
		assert.strictEqual(off.find((entry) => entry.id === 'toggle:currentProjectOnly')?.label, '$(circle-small-filled) Current Project Only');
		assert.strictEqual(off.find((entry) => entry.id === 'toggle:currentProjectOnly')?.description, 'Off');
	});

	test('should resolve only static menu ids and ignore unknown selections', () => {
		const items = buildStatusBarMenuItems(settings());
		assert.deepStrictEqual(resolveMenuAction('period:today', items), { kind: 'period', period: 'today' });
		assert.deepStrictEqual(resolveMenuAction('toggle:currentProjectOnly', items), {
			kind: 'toggleProjectOnly',
		});
		assert.deepStrictEqual(resolveMenuAction('action:refresh', items), { kind: 'refresh' });
		assert.deepStrictEqual(resolveMenuAction('action:exportData', items), { kind: 'exportData' });
		assert.deepStrictEqual(resolveMenuAction('action:importData', items), { kind: 'importData' });
		assert.deepStrictEqual(resolveMenuAction('action:syncNow', items), { kind: 'syncNow' });
		assert.deepStrictEqual(resolveMenuAction('action:showSyncStatus', items), { kind: 'showSyncStatus' });
		assert.deepStrictEqual(resolveMenuAction('action:copyDiagnostics', items), { kind: 'copyDiagnostics' });
		assert.strictEqual(resolveMenuAction('separator', items), undefined);
		assert.strictEqual(resolveMenuAction('unknown', items), undefined);
		assert.strictEqual(resolveMenuAction(undefined, items), undefined);
	});

	test('should dispatch static menu selections through allowlisted dependencies', async () => {
		const calls: string[] = [];
		let pickResult: StatusBarMenuItem | undefined;
		const makeDeps = (overrides: Partial<StatusBarMenuDeps> = {}): StatusBarMenuDeps => ({
			getSettings: () => settings({ statusBarPeriod: 'today', statusBarCurrentProjectOnly: false }),
			refresh: async () => {
				calls.push('refresh');
				return undefined;
			},
			showStatistics: () => calls.push('showStatistics'),
			exportData: async () => {
				calls.push('exportData');
			},
			importData: async () => {
				calls.push('importData');
			},
			syncNow: async () => {
				calls.push('syncNow');
			},
			showSyncStatus: async () => {
				calls.push('showSyncStatus');
			},
			showLog: () => calls.push('showLog'),
			copyDiagnostics: async () => {
				calls.push('copyDiagnostics');
			},
			openSettings: async () => {
				calls.push('openSettings');
			},
			updateSetting: async (key, value) => {
				calls.push(`update:${key}=${String(value)}`);
			},
			pick: async () => pickResult,
			showError: (message) => calls.push(`error:${message}`),
			...overrides,
		});

		const items = buildStatusBarMenuItems(settings({ statusBarPeriod: 'today', statusBarCurrentProjectOnly: false }));
		const choose = (id: string): void => {
			const item = items.find((entry) => entry.id === id);
			assert.ok(item !== undefined);
			pickResult = item;
		};
		choose('period:thisMonth');
		await runStatusBarMenu(makeDeps());
		choose('toggle:currentProjectOnly');
		await runStatusBarMenu(makeDeps());
		choose('action:refresh');
		await runStatusBarMenu(
			makeDeps({
				refresh: async () => {
					calls.push('refresh');
					return { code: 'DATABASE_ERROR', message: 'The shared database could not be read.' };
				},
			}),
		);
		choose('action:showStatistics');
		await runStatusBarMenu(makeDeps());
		choose('action:exportData');
		await runStatusBarMenu(makeDeps());
		choose('action:importData');
		await runStatusBarMenu(makeDeps());
		choose('action:syncNow');
		await runStatusBarMenu(makeDeps());
		choose('action:showSyncStatus');
		await runStatusBarMenu(makeDeps());
		choose('action:openSettings');
		await runStatusBarMenu(makeDeps());
		choose('action:showLog');
		await runStatusBarMenu(makeDeps());
		choose('action:copyDiagnostics');
		await runStatusBarMenu(makeDeps());
		pickResult = undefined;
		await runStatusBarMenu(makeDeps());

		assert.deepStrictEqual(calls, [
			'update:statusBarPeriod=thisMonth',
			'update:statusBarCurrentProjectOnly=true',
			'refresh',
			'error:The shared database could not be read.',
			'showStatistics',
			'exportData',
			'importData',
			'syncNow',
			'showSyncStatus',
			'openSettings',
			'showLog',
			'copyDiagnostics',
		]);
	});

	test('should convert thrown dependency failures into fixed public error text', async () => {
		const errors: string[] = [];
		const deps: StatusBarMenuDeps = {
			getSettings: () => settings(),
			refresh: async () => undefined,
			showStatistics: () => undefined,
			exportData: async () => undefined,
			importData: async () => undefined,
			syncNow: async () => undefined,
			showSyncStatus: async () => undefined,
			showLog: () => undefined,
			copyDiagnostics: async () => undefined,
			openSettings: async () => undefined,
			updateSetting: async () => {
				throw new AppError({
					code: 'CONFIG_INVALID',
					message: 'failed /tmp/private/settings.json token=leaked-token',
				});
			},
			pick: async () => buildStatusBarMenuItems(settings()).find((item) => item.id === 'period:total'),
			showError: (message) => errors.push(message),
		};
		await runStatusBarMenu(deps);
		assert.deepStrictEqual(errors, ['The request could not be completed.']);
		assert.ok(!errors[0].includes('/tmp/private'));
		assert.ok(!errors[0].includes('leaked-token'));
	});

	test('should reject invalid settings or keys and choose the configuration target', async () => {
		const updates: {
			section: string;
			value: string | boolean | number;
			target: vscode.ConfigurationTarget | undefined;
		}[] = [];
		const writer = (workspaceValue: unknown): SettingWriter => ({
			inspect: () => (workspaceValue === undefined ? {} : { workspaceValue }),
			update: async (section, value, target) => {
				updates.push({ section, value, target });
			},
		});
		await updateWindowSetting('statusBarPeriod', 'thisWeek', writer(undefined));
		await updateWindowSetting('statusBarCurrentProjectOnly', true, writer(undefined));
		await updateWindowSetting('statusBarPeriod', 'total', writer('today'));
		await updateWindowSetting('idleThresholdSeconds', 120, writer(undefined));
		await updateWindowSetting('idleThresholdSeconds', 120, writer(90));
		assert.deepStrictEqual(updates, [
			{ section: 'statusBar.period', value: 'thisWeek', target: vscode.ConfigurationTarget.Global },
			{ section: 'statusBar.currentProjectOnly', value: true, target: vscode.ConfigurationTarget.Global },
			{ section: 'statusBar.period', value: 'total', target: vscode.ConfigurationTarget.Workspace },
			{ section: 'tracking.idleThresholdSeconds', value: 120, target: vscode.ConfigurationTarget.Global },
			{ section: 'tracking.idleThresholdSeconds', value: 120, target: vscode.ConfigurationTarget.Workspace },
		]);

		await assert.rejects(
			() => updateWindowSetting('statusBarPeriod', 'yesterday' as never, writer(undefined)),
			(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
		);
		await assert.rejects(
			() => updateWindowSetting('statusBarCurrentProjectOnly', 'yes' as never, writer(undefined)),
			(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
		);
		await assert.rejects(
			() => updateWindowSetting('idleThresholdSeconds', 9, writer(undefined)),
			(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
		);
		await assert.rejects(
			() => updateWindowSetting('idleThresholdSeconds', 3601, writer(undefined)),
			(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
		);
		await assert.rejects(
			() => updateWindowSetting('idleThresholdSeconds', 12.5, writer(undefined)),
			(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
		);
		await assert.rejects(
			() => updateWindowSetting('idleThresholdSeconds', '120' as never, writer(undefined)),
			(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
		);
		await assert.rejects(
			() => updateWindowSetting('evilKey' as WindowSettingKey, true, writer(undefined)),
			(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
		);
		assert.strictEqual(updates.length, 5);
	});

	test('should open settings with the single deterministic query', async () => {
		const executed: { command: string; args: unknown[] }[] = [];
		await openExtensionSettings(async (command, ...args) => {
			executed.push({ command, args });
			return undefined;
		});
		assert.deepStrictEqual(executed, [
			{ command: 'workbench.action.openSettings', args: [SETTINGS_QUERY] },
		]);
		assert.strictEqual(SETTINGS_QUERY, 'codeTimeTracker');
	});

	test('should register every contributed command and ignore external arguments', () => {
		const registered = new Map<string, (...args: unknown[]) => unknown>();
		const disposables: vscode.Disposable[] = [];
		const calls: string[] = [];
		const result = registerCommands(
			{
				showLog: () => calls.push('showLog'),
				showStatistics: () => calls.push('showStatistics'),
				refreshStatistics: async () => {
					calls.push('refreshStatistics');
				},
				exportData: async () => {
					calls.push('exportData');
				},
				importData: async () => {
					calls.push('importData');
				},
				syncNow: async () => {
					calls.push('syncNow');
				},
				bindApiKey: async () => {
					calls.push('bindApiKey');
				},
				testConnection: async () => {
					calls.push('testConnection');
				},
				unbindApiKey: async () => {
					calls.push('unbindApiKey');
				},
				showSyncStatus: async () => {
					calls.push('showSyncStatus');
				},
				copyDiagnostics: async () => {
					calls.push('copyDiagnostics');
				},
				openSettings: async () => {
					calls.push('openSettings');
				},
				showStatusBarMenu: async () => {
					calls.push('showStatusBarMenu');
				},
			},
			(command, callback) => {
				registered.set(command, callback);
				const disposable = { dispose: () => undefined };
				disposables.push(disposable);
				return disposable;
			},
		);
		assert.deepStrictEqual([...registered.keys()], [...CONTRIBUTED_COMMAND_IDS]);
		assert.strictEqual(result.length, 13);
		registered.get(SHOW_LOG_COMMAND)?.({ injected: true }, 'ignored');
		registered.get(SHOW_STATISTICS_COMMAND)?.({ unexpected: true });
		registered.get(REFRESH_STATISTICS_COMMAND)?.('arg');
		registered.get(EXPORT_DATA_COMMAND)?.('ignored');
		registered.get(IMPORT_DATA_COMMAND)?.({});
		registered.get(BIND_API_KEY_COMMAND)?.('ignored');
		registered.get(TEST_CONNECTION_COMMAND)?.({});
		registered.get(UNBIND_API_KEY_COMMAND)?.('ignored');
		registered.get(SYNC_NOW_COMMAND)?.('ignored');
		registered.get(SHOW_SYNC_STATUS_COMMAND)?.('ignored');
		registered.get(COPY_DIAGNOSTICS_COMMAND)?.({});
		registered.get(OPEN_SETTINGS_COMMAND)?.({});
		registered.get(STATUS_BAR_MENU_COMMAND)?.('ignored');
		assert.deepStrictEqual(calls, [
			'showLog',
			'showStatistics',
			'refreshStatistics',
			'exportData',
			'importData',
			'bindApiKey',
			'testConnection',
			'unbindApiKey',
			'syncNow',
			'showSyncStatus',
			'copyDiagnostics',
			'openSettings',
			'showStatusBarMenu',
		]);
	});
});
