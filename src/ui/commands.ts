import * as vscode from 'vscode';
import { AppError } from '../common/errors';
import {
	CONFIG_SECTION,
	SETTING_BOUNDS,
	SETTING_KEYS,
	STATUS_BAR_PERIODS,
	type ExtensionSettings,
	type StatusBarPeriod,
} from '../common/settings';
import { projectPublicFailure, type PublicFailure } from './public-errors';
import { STATUS_BAR_PERIOD_LABELS, settingsUpdateTarget } from './status-bar-model';

export const SHOW_LOG_COMMAND = 'code-time-tracker-vscode.showLog';
export const SHOW_STATISTICS_COMMAND = 'code-time-tracker-vscode.showStatistics';
export const REFRESH_STATISTICS_COMMAND = 'code-time-tracker-vscode.refreshStatistics';
export const OPEN_SETTINGS_COMMAND = 'code-time-tracker-vscode.openSettings';
export const STATUS_BAR_MENU_COMMAND = 'code-time-tracker-vscode.statusBarMenu';
export const EXPORT_DATA_COMMAND = 'code-time-tracker-vscode.exportData';
export const IMPORT_DATA_COMMAND = 'code-time-tracker-vscode.importData';
export const BIND_API_KEY_COMMAND = 'code-time-tracker-vscode.bindApiKey';
export const TEST_CONNECTION_COMMAND = 'code-time-tracker-vscode.testConnection';
export const UNBIND_API_KEY_COMMAND = 'code-time-tracker-vscode.unbindApiKey';
export const SYNC_NOW_COMMAND = 'code-time-tracker-vscode.syncNow';
export const SHOW_SYNC_STATUS_COMMAND = 'code-time-tracker-vscode.showSyncStatus';
export const COPY_DIAGNOSTICS_COMMAND = 'code-time-tracker-vscode.copyDiagnostics';

/** All command ids contributed by package.json; kept in manifest order for verification. */
export const CONTRIBUTED_COMMAND_IDS = [
	SHOW_LOG_COMMAND,
	SHOW_STATISTICS_COMMAND,
	REFRESH_STATISTICS_COMMAND,
	OPEN_SETTINGS_COMMAND,
	STATUS_BAR_MENU_COMMAND,
	EXPORT_DATA_COMMAND,
	IMPORT_DATA_COMMAND,
	BIND_API_KEY_COMMAND,
	TEST_CONNECTION_COMMAND,
	UNBIND_API_KEY_COMMAND,
	SYNC_NOW_COMMAND,
	SHOW_SYNC_STATUS_COMMAND,
	COPY_DIAGNOSTICS_COMMAND,
] as const;

/** Single deterministic query used by the Open Settings command. */
export const SETTINGS_QUERY = 'codeTimeTracker';

export type WindowSettingKey = 'statusBarPeriod' | 'statusBarCurrentProjectOnly' | 'idleThresholdSeconds';

export type WindowSettingValue = StatusBarPeriod | boolean | number;

export interface StatusBarMenuAction {
	readonly kind:
		| 'period'
		| 'toggleProjectOnly'
		| 'refresh'
		| 'showStatistics'
		| 'exportData'
		| 'importData'
		| 'syncNow'
		| 'showSyncStatus'
		| 'openSettings'
		| 'showLog'
		| 'copyDiagnostics';
	readonly period?: StatusBarPeriod;
}

export interface StatusBarMenuItem extends vscode.QuickPickItem {
	readonly id: string;
	readonly action?: StatusBarMenuAction;
}

export const MENU_SEPARATOR_ID = 'separator';

/** Builds the static status bar quick menu with explicit checked markers (single-select ignores `picked`). */
export function buildStatusBarMenuItems(settings: ExtensionSettings): StatusBarMenuItem[] {
	const items: StatusBarMenuItem[] = [];
	for (const period of STATUS_BAR_PERIODS) {
		const current = settings.statusBarPeriod === period;
		items.push({
			id: `period:${period}`,
			label: `${current ? '$(check)' : '$(circle-small-filled)'} ${STATUS_BAR_PERIOD_LABELS[period]}`,
			description: current ? 'Current period' : undefined,
			action: { kind: 'period', period },
		});
	}
	const projectOnly = settings.statusBarCurrentProjectOnly;
	items.push({
		id: 'toggle:currentProjectOnly',
		label: `${projectOnly ? '$(check)' : '$(circle-small-filled)'} Current Project Only`,
		description: projectOnly ? 'On' : 'Off',
		action: { kind: 'toggleProjectOnly' },
	});
	items.push({
		id: MENU_SEPARATOR_ID,
		label: '',
		kind: vscode.QuickPickItemKind.Separator,
	});
	items.push(
		{ id: 'action:refresh', label: 'Refresh', action: { kind: 'refresh' } },
		{ id: 'action:showStatistics', label: 'Show Statistics', action: { kind: 'showStatistics' } },
		{ id: 'action:exportData', label: 'Export Data', action: { kind: 'exportData' } },
		{ id: 'action:importData', label: 'Import Data', action: { kind: 'importData' } },
		{ id: 'action:syncNow', label: 'Sync Now', action: { kind: 'syncNow' } },
		{ id: 'action:showSyncStatus', label: 'Sync Status', action: { kind: 'showSyncStatus' } },
		{ id: 'action:openSettings', label: 'Open Settings', action: { kind: 'openSettings' } },
		{ id: 'action:showLog', label: 'Show Log', action: { kind: 'showLog' } },
		{ id: 'action:copyDiagnostics', label: 'Copy Diagnostics', action: { kind: 'copyDiagnostics' } },
	);
	return items;
}

/** Maps a QuickPick selection id through the static menu list; unknown/undefined selections are ignored. */
export function resolveMenuAction(
	selectedId: string | undefined,
	items: readonly StatusBarMenuItem[],
): StatusBarMenuAction | undefined {
	if (selectedId === undefined) {
		return undefined;
	}
	return items.find((item) => item.id === selectedId)?.action;
}

export interface StatusBarMenuDeps {
	readonly getSettings: () => ExtensionSettings;
	readonly refresh: () => Promise<PublicFailure | undefined>;
	readonly showStatistics: () => void;
	readonly exportData: () => Promise<void>;
	readonly importData: () => Promise<void>;
	readonly syncNow: () => Promise<void>;
	readonly showSyncStatus: () => Promise<void>;
	readonly showLog: () => void;
	readonly copyDiagnostics: () => Promise<void>;
	readonly openSettings: () => Promise<void>;
	readonly updateSetting: (key: WindowSettingKey, value: WindowSettingValue) => Promise<void>;
	readonly pick: (
		items: readonly StatusBarMenuItem[],
		options: vscode.QuickPickOptions,
	) => Thenable<StatusBarMenuItem | undefined>;
	readonly showError: (message: string) => void;
}

/** Runs the status bar quick menu and dispatches the selected static action. */
export async function runStatusBarMenu(deps: StatusBarMenuDeps): Promise<void> {
	try {
		const settings = deps.getSettings();
		const items = buildStatusBarMenuItems(settings);
		const selected = await deps.pick(items, { placeHolder: 'Code Time Tracker' });
		const action = resolveMenuAction(selected?.id, items);
		if (action === undefined) {
			return;
		}
		switch (action.kind) {
			case 'period':
				if (action.period !== undefined) {
					await deps.updateSetting('statusBarPeriod', action.period);
				}
				break;
			case 'toggleProjectOnly':
				await deps.updateSetting('statusBarCurrentProjectOnly', !settings.statusBarCurrentProjectOnly);
				break;
			case 'refresh': {
				const failure = await deps.refresh();
				if (failure !== undefined) {
					deps.showError(failure.message);
				}
				break;
			}
			case 'showStatistics':
				deps.showStatistics();
				break;
			case 'exportData':
				await deps.exportData();
				break;
			case 'importData':
				await deps.importData();
				break;
			case 'syncNow':
				await deps.syncNow();
				break;
			case 'showSyncStatus':
				await deps.showSyncStatus();
				break;
			case 'openSettings':
				await deps.openSettings();
				break;
			case 'showLog':
				deps.showLog();
				break;
			case 'copyDiagnostics':
				await deps.copyDiagnostics();
				break;
		}
	} catch (error: unknown) {
		deps.showError(projectPublicFailure(error).message);
	}
}

/** Minimal configuration surface used by `updateWindowSetting` (injectable in tests). */
export interface SettingWriter {
	inspect(section: string): { readonly workspaceValue?: unknown } | undefined;
	update(
		section: string,
		value: string | boolean | number,
		target?: vscode.ConfigurationTarget,
	): Thenable<void>;
}

const WINDOW_SETTING_SECTIONS: Readonly<Record<WindowSettingKey, string>> = {
	statusBarPeriod: SETTING_KEYS.statusBarPeriod,
	statusBarCurrentProjectOnly: SETTING_KEYS.statusBarCurrentProjectOnly,
	idleThresholdSeconds: SETTING_KEYS.idleThresholdSeconds,
};

/**
 * Updates one of the three allowlisted window-scope settings with type/value validation. Writes
 * to the workspace only when the user already overrides the setting there, otherwise Global, so
 * a status bar click or settings-panel save never modifies unrelated repository settings files.
 */
export async function updateWindowSetting(
	key: WindowSettingKey,
	value: WindowSettingValue,
	writer: SettingWriter = vscode.workspace.getConfiguration(CONFIG_SECTION),
): Promise<void> {
	let section: string;
	let normalized: string | boolean | number;
	switch (key) {
		case 'statusBarPeriod': {
			if (typeof value !== 'string' || !(STATUS_BAR_PERIODS as readonly string[]).includes(value)) {
				throw new AppError({ code: 'CONFIG_INVALID', message: 'Invalid status bar period.' });
			}
			section = WINDOW_SETTING_SECTIONS.statusBarPeriod;
			normalized = value;
			break;
		}
		case 'statusBarCurrentProjectOnly': {
			if (typeof value !== 'boolean') {
				throw new AppError({ code: 'CONFIG_INVALID', message: 'Invalid project scope value.' });
			}
			section = WINDOW_SETTING_SECTIONS.statusBarCurrentProjectOnly;
			normalized = value;
			break;
		}
		case 'idleThresholdSeconds': {
			const bounds = SETTING_BOUNDS.idleThresholdSeconds;
			if (
				typeof value !== 'number' ||
				!Number.isInteger(value) ||
				value < bounds.min ||
				value > bounds.max
			) {
				throw new AppError({ code: 'CONFIG_INVALID', message: 'Invalid idle threshold.' });
			}
			section = WINDOW_SETTING_SECTIONS.idleThresholdSeconds;
			normalized = value;
			break;
		}
		default:
			throw new AppError({ code: 'CONFIG_INVALID', message: 'Invalid window setting.' });
	}
	const inspected = writer.inspect(section);
	const target =
		settingsUpdateTarget({ workspaceValue: inspected?.workspaceValue }) === 'workspace'
			? vscode.ConfigurationTarget.Workspace
			: vscode.ConfigurationTarget.Global;
	await writer.update(section, normalized, target);
}

/** Opens VS Code settings filtered to this extension's configuration section. */
export async function openExtensionSettings(
	execute: (command: string, ...args: unknown[]) => Thenable<unknown> = (command, ...args) =>
		vscode.commands.executeCommand(command, ...args),
): Promise<void> {
	await execute('workbench.action.openSettings', SETTINGS_QUERY);
}

export type RegisterCommand = (
	command: string,
	callback: (...args: unknown[]) => unknown,
) => vscode.Disposable;

export interface CommandActions {
	readonly showLog: () => void;
	readonly showStatistics: () => void;
	readonly refreshStatistics: () => Promise<void> | void;
	readonly exportData: () => Promise<void> | void;
	readonly importData: () => Promise<void> | void;
	readonly syncNow: () => Promise<void> | void;
	readonly bindApiKey: () => Promise<void> | void;
	readonly testConnection: () => Promise<void> | void;
	readonly unbindApiKey: () => Promise<void> | void;
	readonly showSyncStatus: () => Promise<void> | void;
	readonly copyDiagnostics: () => Promise<void> | void;
	readonly openSettings: () => Promise<void> | void;
	readonly showStatusBarMenu: () => Promise<void> | void;
}

/** Registers all contributed commands; callbacks ignore any externally supplied arguments. */
export function registerCommands(
	actions: CommandActions,
	register: RegisterCommand = (command, callback) =>
		vscode.commands.registerCommand(command, callback),
): vscode.Disposable[] {
	return [
		register(SHOW_LOG_COMMAND, () => {
			actions.showLog();
		}),
		register(SHOW_STATISTICS_COMMAND, () => {
			actions.showStatistics();
		}),
		register(REFRESH_STATISTICS_COMMAND, () => actions.refreshStatistics()),
		register(OPEN_SETTINGS_COMMAND, () => actions.openSettings()),
		register(STATUS_BAR_MENU_COMMAND, () => actions.showStatusBarMenu()),
		register(EXPORT_DATA_COMMAND, () => actions.exportData()),
		register(IMPORT_DATA_COMMAND, () => actions.importData()),
		register(BIND_API_KEY_COMMAND, () => actions.bindApiKey()),
		register(TEST_CONNECTION_COMMAND, () => actions.testConnection()),
		register(UNBIND_API_KEY_COMMAND, () => actions.unbindApiKey()),
		register(SYNC_NOW_COMMAND, () => actions.syncNow()),
		register(SHOW_SYNC_STATUS_COMMAND, () => actions.showSyncStatus()),
		register(COPY_DIAGNOSTICS_COMMAND, () => actions.copyDiagnostics()),
	];
}
