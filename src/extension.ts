import * as os from 'os';
import * as vscode from 'vscode';
import { getSettings, onDidChangeSettings } from './common/config';
import type { DiagnosticsInput, DiagnosticsStorageState } from './common/diagnostics';
import { AppError } from './common/errors';
import { createLogBuffer, createLogger, type Logger } from './common/logger';
import { canonicalizePathForComparison, currentDatabasePath, pathsEqualForComparison } from './common/paths';
import { mapPlatform } from './common/platform';
import { ApiKeyStore } from './common/secrets';
import { CONFIG_SECTION, SETTING_KEYS } from './common/settings';
import { createDataTransferService, databaseProtectionPaths } from './import-export/service';
import { createWorkerTransferRunner } from './import-export/worker-client';
import type { OwnerScope } from './storage/models';
import { StorageClient } from './storage/client';
import { TrackingController } from './tracking/controller';
import { createSyncApi, probePublicConfig } from './sync/api';
import { createSyncBindingService, type SyncBindingService } from './sync/binding';
import { createSyncCoordinator, type SyncRunResult } from './sync/coordinator';
import { buildDeviceMetadata } from './sync/device';
import { proxyConfigurationIssue } from './sync/http';
import { createSyncScheduler, type SyncScheduler } from './sync/scheduler';
import { SyncStateStore } from './sync/state';
import { createSyncAutomation, type SyncAutomation } from './sync/wiring';
import {
	buildDiagnosticsSyncState,
	buildSyncStatusInput,
	createObservabilityCommands,
} from './ui/observability-commands';
import { createSyncCommandFlows, type SyncCommandFlows } from './ui/sync-commands';
import type { DataTransferFlows } from './ui/data-transfer';
import { createVscodeDataTransferFlows } from './ui/data-transfer-vscode';
import {
	openExtensionSettings,
	registerCommands,
	runStatusBarMenu,
	updateWindowSetting,
} from './ui/commands';
import { resolveCurrentProjectName } from './ui/current-project';
import { projectPublicFailure, type PublicFailure } from './ui/public-errors';
import { StatusBarController } from './ui/status-bar';
import { liveSeconds } from './ui/status-bar-model';
import { describeSyncStatus, type SyncStatusSummary } from './ui/sync-status-model';
import { SettingsActionUnavailableError } from './ui/settings-actions';
import {
	SETTINGS_PANEL_TITLE,
	SETTINGS_PANEL_VIEW_TYPE,
	SettingsPanelController,
} from './ui/settings-panel';
import {
	STATISTICS_PANEL_TITLE,
	STATISTICS_PANEL_VIEW_TYPE,
	StatisticsPanelController,
} from './ui/statistics-panel';
import { createStatsProvider } from './ui/stats-provider';
import { createVscodePanelSurface } from './ui/webview-surface';
import type { ExtensionToWebviewMessage } from './webview/protocol';
import type { SettingsExtensionMessage } from './webview/settings-protocol';

export const OUTPUT_CHANNEL_NAME = 'Code Time Tracker';

const CHECK_INTERVAL_MS = 5_000;
const CHECKPOINT_INTERVAL_MS = 30_000;
const DEACTIVATE_BUDGET_MS = 4_000;
const STORAGE_DISABLED_MESSAGE = 'Code Time Tracker storage is disabled in this test mode.';

/** Test-only database override; never honoured outside the test extension mode. */
const TEST_DATABASE_PATH_VARIABLE = 'CTT_TEST_DATABASE_PATH';
/** Development-only database override; never honoured in production. */
const DEVELOPMENT_DATABASE_PATH_VARIABLE = 'CTT_DATABASE_PATH';

interface ExtensionState {
	readonly logger: Logger;
	readonly client?: StorageClient;
	readonly initialization?: Promise<void>;
}

let state: ExtensionState | undefined;
let activeController: TrackingController | undefined;
let activeScheduler: SyncScheduler | undefined;
let activeStatusBar: StatusBarController | undefined;
let activePanel: StatisticsPanelController | undefined;
let activeSettingsPanel: SettingsPanelController | undefined;
let activeDatabasePath: string | undefined;
let deactivating = false;

/**
 * Resolves the shared database path for the current extension mode.
 *
 * Production always uses the shared database. Development may point at another file explicitly.
 * The test mode only accepts a dedicated test path, so an automated run can never write into the
 * operator's real database.
 */
export function resolveDatabasePathForMode(
	mode: vscode.ExtensionMode,
	environment: NodeJS.ProcessEnv = process.env,
): string | undefined {
	if (mode === vscode.ExtensionMode.Test) {
		const candidate = environment[TEST_DATABASE_PATH_VARIABLE]?.trim();
		if (!candidate || !isSeparateFromSharedDatabase(candidate)) {
			return undefined;
		}
		return candidate;
	}
	if (mode === vscode.ExtensionMode.Development) {
		const candidate = environment[DEVELOPMENT_DATABASE_PATH_VARIABLE]?.trim();
		return candidate ? candidate : currentDatabasePath();
	}
	return currentDatabasePath();
}

/**
 * True when the candidate path provably differs from the shared database.
 *
 * Both sides are canonicalized (symlinks resolved, relative segments folded) before the
 * comparison, and any resolution error refuses the candidate: the guard must fail closed.
 */
export function isSeparateFromSharedDatabase(candidate: string, shared: string = currentDatabasePath()): boolean {
	try {
		return !pathsEqualForComparison(
			canonicalizePathForComparison(candidate),
			canonicalizePathForComparison(shared),
		);
	} catch {
		return false;
	}
}

/**
 * Refreshes the status bar and any open statistics panel through one shared path. Returns the
 * public status bar failure for menu callers; shows the storage-disabled message only when
 * neither surface exists.
 */
export async function refreshStatisticsSurfaces(
	statusBar: Pick<StatusBarController, 'refresh'> | undefined,
	panel: Pick<StatisticsPanelController, 'refresh'> | undefined,
	onStorageDisabled: () => void,
): Promise<PublicFailure | undefined> {
	if (statusBar === undefined && panel === undefined) {
		onStorageDisabled();
		return undefined;
	}
	const failure = statusBar === undefined ? undefined : await statusBar.refresh();
	panel?.refresh();
	return failure;
}

export function activate(context: vscode.ExtensionContext): void {
	deactivating = false;
	const outputChannel = vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME, { log: true });
	const logBuffer = createLogBuffer();
	const logger = createLogger(outputChannel, { buffer: logBuffer });
	context.subscriptions.push(outputChannel);
	const showLog = (): void => {
		outputChannel.show(true);
	};

	const databasePath = resolveDatabasePathForMode(context.extensionMode);
	activeDatabasePath = databasePath;
	let storageStatus: DiagnosticsStorageState = { status: 'disabled' };
	const syncState = new SyncStateStore({
		get: (key) => context.globalState.get(key),
		update: (key, value) => context.globalState.update(key, value),
	});
	const packageVersion =
		typeof context.extension.packageJSON?.version === 'string' ? context.extension.packageJSON.version : '0.0.0';
	const getHttpProxy = (): unknown => vscode.workspace.getConfiguration('http').get('proxy');
	const resourcesRoot = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview');
	let binding: SyncBindingService | undefined;
	let syncBindingReady = false;
	let storageClient: StorageClient | undefined;
	let ownerProvider: () => OwnerScope = () => ({ kind: 'unbound' });
	const collectDiagnostics = async (): Promise<DiagnosticsInput> => {
		const settings = getSettings();
		const activeBinding = syncBindingReady ? binding : undefined;
		const status = activeBinding === undefined ? undefined : await activeBinding.getStatus();
		return {
			extensionVersion: packageVersion,
			vscodeVersion: vscode.version,
			osDescription: `${process.platform} ${os.release()}`,
			storage: storageStatus,
			sync: buildDiagnosticsSyncState({
				syncEnabled: settings.syncEnabled,
				serverConfigured: settings.serverUrl.trim().length > 0,
				...(status === undefined ? {} : { status }),
				cursorResetPending: syncState.cursorResetPending,
				pendingBinding: syncState.pendingBinding.status,
				pendingReplay: syncState.pendingReplay !== undefined,
			}),
			logRecords: logBuffer.snapshot(),
		};
	};
	const getSyncStatus = async (): Promise<SyncStatusSummary | undefined> => {
		const activeBinding = syncBindingReady ? binding : undefined;
		if (activeBinding === undefined) {
			return undefined;
		}
		const settings = getSettings();
		const status = await activeBinding.getStatus();
		return describeSyncStatus(buildSyncStatusInput(settings.syncEnabled, status));
	};
	const observability = createObservabilityCommands({
		collectDiagnostics,
		getSyncStatus,
		copy: async (text) => {
			await vscode.env.clipboard.writeText(text);
		},
		showInfo: (message) => {
			void vscode.window.showInformationMessage(message);
		},
		showError: (message) => {
			void vscode.window.showErrorMessage(message);
		},
		logger,
	});
	const showSyncStatus = observability.showSyncStatus;
	const copyDiagnostics = observability.copyDiagnostics;

	let statusBar: StatusBarController | undefined;
	let panel: StatisticsPanelController | undefined;
	let transferFlows: DataTransferFlows | undefined;
	let syncFlows: SyncCommandFlows | undefined;
	let scheduler: SyncScheduler | undefined;
	let automation: SyncAutomation | undefined;
	const showStorageDisabledError = (): void => {
		void vscode.window.showErrorMessage(STORAGE_DISABLED_MESSAGE);
	};
	const settingsPanel = new SettingsPanelController({
		createSurface: () => {
			const webviewPanel = vscode.window.createWebviewPanel(
				SETTINGS_PANEL_VIEW_TYPE,
				SETTINGS_PANEL_TITLE,
				vscode.ViewColumn.Active,
				{
					enableScripts: true,
					localResourceRoots: [resourcesRoot],
					retainContextWhenHidden: false,
				},
			);
			return createVscodePanelSurface<SettingsExtensionMessage>(
				webviewPanel,
				vscode.Uri.joinPath(resourcesRoot, 'settings.js'),
				vscode.Uri.joinPath(resourcesRoot, 'settings.css'),
			);
		},
		getSettings,
		saveSettings: async (next) => {
			const configuration = vscode.workspace.getConfiguration(CONFIG_SECTION);
			await configuration.update(
				SETTING_KEYS.syncEnabled,
				next.syncEnabled,
				vscode.ConfigurationTarget.Global,
			);
			await configuration.update(
				SETTING_KEYS.serverUrl,
				next.serverUrl,
				vscode.ConfigurationTarget.Global,
			);
			await configuration.update(
				SETTING_KEYS.syncIntervalMinutes,
				next.syncIntervalMinutes,
				vscode.ConfigurationTarget.Global,
			);
			await updateWindowSetting('idleThresholdSeconds', next.idleThresholdSeconds);
			await updateWindowSetting('statusBarPeriod', next.statusBarPeriod);
			await updateWindowSetting('statusBarCurrentProjectOnly', next.statusBarCurrentProjectOnly);
		},
		probeServer: async (server) =>
			await probePublicConfig(server, { httpProxy: getHttpProxy, environment: process.env }),
		getSyncStatus: async () => {
			const activeBinding = syncBindingReady ? binding : undefined;
			return activeBinding === undefined ? undefined : await activeBinding.getStatus();
		},
		getPendingCount: async () => {
			const activeClient = storageClient;
			if (activeClient === undefined || storageStatus.status !== 'ready') {
				return null;
			}
			try {
				return (await activeClient.listDirty(ownerProvider())).length;
			} catch (error: unknown) {
				logger.warn(
					'Pending session count could not be read.',
					error instanceof AppError ? error.code : 'unknown',
				);
				return null;
			}
		},
		bindApiKey: async (apiKey) => {
			const activeBinding = syncBindingReady ? binding : undefined;
			if (activeBinding === undefined) {
				throw new SettingsActionUnavailableError(STORAGE_DISABLED_MESSAGE);
			}
			await activeBinding.bindApiKey(apiKey);
			automation?.notifyBound();
			await refreshSurfaces();
		},
		confirmUnbind: async () =>
			(await vscode.window.showWarningMessage(
				'Remove the stored API key from Code Time Tracker?',
				{ modal: true },
				'Unbind',
			)) === 'Unbind',
		unbindApiKey: async () => {
			const activeBinding = syncBindingReady ? binding : undefined;
			if (activeBinding === undefined) {
				throw new SettingsActionUnavailableError(STORAGE_DISABLED_MESSAGE);
			}
			await activeBinding.unbindApiKey();
			await refreshSurfaces();
		},
		runSyncNow: async (): Promise<SyncRunResult> =>
			scheduler !== undefined
				? scheduler.triggerNow('manual')
				: { outcome: 'skipped', reason: 'unbound' },
		openExternal: async (url) => {
			try {
				const opened = await vscode.env.openExternal(vscode.Uri.parse(url));
				if (!opened) {
					logger.warn('The external settings page could not be opened.');
				}
			} catch {
				logger.warn('The external settings page could not be opened.');
			}
		},
		openNativeSettings: async () => {
			await openExtensionSettings();
		},
		onDebug: (message) => logger.debug(message),
	});
	activeSettingsPanel = settingsPanel;
	context.subscriptions.push({
		dispose: () => {
			settingsPanel.dispose();
		},
	});
	context.subscriptions.push(
		onDidChangeSettings(() => {
			settingsPanel.refresh();
		}),
	);
	async function refreshSurfaces(): Promise<void> {
		const failure = await refreshStatisticsSurfaces(statusBar, panel, showStorageDisabledError);
		if (failure !== undefined) {
			void vscode.window.showErrorMessage(failure.message);
		}
		settingsPanel.refresh();
	}
	const exportData = async (): Promise<void> => {
		if (transferFlows === undefined) {
			showStorageDisabledError();
			return;
		}
		await transferFlows.exportData();
	};
	const importData = async (): Promise<void> => {
		if (transferFlows === undefined) {
			showStorageDisabledError();
			return;
		}
		await transferFlows.importData();
	};
	const bindApiKey = async (): Promise<void> => {
		if (syncFlows === undefined) {
			showStorageDisabledError();
			return;
		}
		await syncFlows.bindApiKey();
		automation?.notifyBound();
	};
	const syncNow = async (): Promise<void> => {
		if (syncFlows === undefined) {
			showStorageDisabledError();
			return;
		}
		await syncFlows.syncNow();
	};
	const testConnection = async (): Promise<void> => {
		if (syncFlows === undefined) {
			showStorageDisabledError();
			return;
		}
		await syncFlows.testConnection();
	};
	const unbindApiKey = async (): Promise<void> => {
		if (syncFlows === undefined) {
			showStorageDisabledError();
			return;
		}
		await syncFlows.unbindApiKey();
	};
	const showStatistics = (): void => {
		if (panel === undefined) {
			showStorageDisabledError();
			return;
		}
		panel.show();
	};
	const refreshStatistics = async (): Promise<void> => {
		const failure = await refreshStatisticsSurfaces(statusBar, panel, showStorageDisabledError);
		if (failure !== undefined) {
			void vscode.window.showErrorMessage(failure.message);
		}
	};
	const openSettings = async (): Promise<void> => {
		settingsPanel.open();
	};
	const showStatusBarMenu = async (): Promise<void> => {
		if (statusBar === undefined) {
			showStorageDisabledError();
			return;
		}
		await runStatusBarMenu({
			getSettings,
			refresh: () => refreshStatisticsSurfaces(statusBar, panel, showStorageDisabledError),
			showStatistics,
			exportData,
			importData,
			syncNow,
			showSyncStatus,
			showLog,
			copyDiagnostics,
			openSettings,
			updateSetting: (key, value) => updateWindowSetting(key, value),
			pick: (items, options) => vscode.window.showQuickPick(items, options),
			showError: (message) => {
				void vscode.window.showErrorMessage(message);
			},
		});
	};
	context.subscriptions.push(
		...registerCommands({
			showLog,
			showStatistics,
			refreshStatistics,
			exportData,
			importData,
			syncNow,
			bindApiKey,
			testConnection,
			unbindApiKey,
			showSyncStatus,
			copyDiagnostics,
			openSettings,
			showStatusBarMenu,
		}),
	);

	if (!databasePath) {
		logger.debug('Tracking is disabled in the test extension mode without a dedicated test database.');
		state = { logger };
		return;
	}

	const client = new StorageClient(
		vscode.Uri.joinPath(context.extensionUri, 'dist', 'storage-worker.js').fsPath,
		databasePath,
	);
	storageClient = client;
	storageStatus = { status: 'initializing' };
	let syncOwnerUserId: string | undefined;
	ownerProvider = (): OwnerScope =>
		syncOwnerUserId === undefined ? { kind: 'unbound' } : { kind: 'bound', userId: syncOwnerUserId };
	const getProxyIssue = (): string | undefined => proxyConfigurationIssue(getHttpProxy(), process.env);
	const syncBinding = createSyncBindingService({
		keyStore: new ApiKeyStore(context.secrets),
		state: syncState,
		storage: client,
		getServerUrl: () => getSettings().serverUrl,
		createApi: (server, expectedOrigin) =>
			createSyncApi({
				server,
				expectedOrigin,
				httpProxy: getHttpProxy,
			}),
		buildDeviceMetadata: (deviceId) =>
			buildDeviceMetadata({
				deviceId,
				hostname: os.hostname(),
				platform: process.platform,
				ideVersion: vscode.version,
				appVersion: packageVersion,
			}),
		getSyncEnabled: () => getSettings().syncEnabled,
		setSyncEnabled: async (enabled) => {
			await vscode.workspace
				.getConfiguration(CONFIG_SECTION)
				.update(SETTING_KEYS.syncEnabled, enabled, vscode.ConfigurationTarget.Global);
		},
		getProxyIssue,
		now: () => new Date(),
		onOwnerChange: (userId) => {
			syncOwnerUserId = userId ?? undefined;
		},
		publicErrorMessage: (error) => projectPublicFailure(error).message,
		logger,
	});
	binding = syncBinding;
	syncFlows = createSyncCommandFlows({
		getBinding: () => (syncBindingReady ? syncBinding : undefined),
		inputApiKey: async () =>
			await vscode.window.showInputBox({
				title: 'Code Time Tracker: Bind API Key',
				prompt: 'Paste the ctt-server API key.',
				placeHolder: 'cttak_...',
				password: true,
				ignoreFocusOut: true,
			}),
		confirmUnbind: async () =>
			(await vscode.window.showWarningMessage(
				'Remove the stored API key from Code Time Tracker?',
				{ modal: true },
				'Unbind',
			)) === 'Unbind',
		showInfo: (message) => {
			void vscode.window.showInformationMessage(message);
		},
		showError: (message) => {
			void vscode.window.showErrorMessage(message);
		},
		refresh: refreshSurfaces,
		runSyncNow: async (): Promise<SyncRunResult> =>
			scheduler !== undefined
				? scheduler.triggerNow('manual')
				: { outcome: 'skipped', reason: 'unbound' },
		unavailableMessage: STORAGE_DISABLED_MESSAGE,
		logger,
	});
	const statsProvider = createStatsProvider(client);
	panel = new StatisticsPanelController({
		createSurface: () => {
			const webviewPanel = vscode.window.createWebviewPanel(
				STATISTICS_PANEL_VIEW_TYPE,
				STATISTICS_PANEL_TITLE,
				vscode.ViewColumn.Active,
				{
					enableScripts: true,
					localResourceRoots: [resourcesRoot],
					retainContextWhenHidden: false,
				},
			);
			return createVscodePanelSurface<ExtensionToWebviewMessage>(
				webviewPanel,
				vscode.Uri.joinPath(resourcesRoot, 'main.js'),
				vscode.Uri.joinPath(resourcesRoot, 'main.css'),
			);
		},
		provider: statsProvider,
		owner: ownerProvider,
		onDebug: (message) => logger.debug(message),
	});
	const panelController = panel;
	activePanel = panelController;
	context.subscriptions.push(
		vscode.window.onDidChangeActiveColorTheme(() => {
			panelController.notifyThemeChanged();
		}),
	);
	context.subscriptions.push({
		dispose: () => {
			panelController.dispose();
		},
	});

	statusBar = new StatusBarController({
		provider: statsProvider,
		owner: ownerProvider,
		getSettings,
		getProjectName: resolveCurrentProjectName,
		getSyncStatus,
		getLiveSeconds: (period, nowEpochMs, projectName) => {
			const session = activeController?.activeSession();
			if (session === undefined) {
				return 0;
			}
			if (projectName !== undefined && session.projectName !== projectName) {
				return 0;
			}
			return liveSeconds(period, nowEpochMs, session, getSettings().idleThresholdSeconds * 1000);
		},
		onSurfaceRefresh: () => {
			panel?.refresh();
		},
		onInfo: (message) => logger.info(message),
		onWarn: (message) => logger.warn(message),
	});
	const statusBarController = statusBar;
	activeStatusBar = statusBarController;
	context.subscriptions.push({
		dispose: () => {
			statusBarController.dispose();
		},
	});

	const transferService = createDataTransferService(
		client,
		createWorkerTransferRunner(
			vscode.Uri.joinPath(context.extensionUri, 'dist', 'data-transfer-worker.js').fsPath,
		),
		{
			owner: ownerProvider,
			protectedPaths: Array.from(
				new Set([
					...databaseProtectionPaths(databasePath),
					...databaseProtectionPaths(currentDatabasePath()),
				]),
			),
			logger,
		},
	);
	transferFlows = createVscodeDataTransferFlows({
		service: transferService,
		refresh: () => refreshStatisticsSurfaces(statusBar, panel, showStorageDisabledError),
		logger,
	});

	const initialization = client
		.initialize()
		.then(async () => {
			storageStatus = { status: 'ready' };
			try {
				await syncBinding.initialize();
			} catch (error: unknown) {
				logger.warn('Sync binding recovery is unavailable.', error instanceof AppError ? error.code : 'unknown');
			}
			syncBindingReady = true;
			if (deactivating) {
				return;
			}
			// The status bar rendered its first summary before startup recovery resolved the
			// sync owner, so refresh now that the owner callback has delivered the bound account.
			const ownerFailure = await refreshStatisticsSurfaces(statusBar, panel, showStorageDisabledError);
			if (ownerFailure !== undefined) {
				void vscode.window.showErrorMessage(ownerFailure.message);
			}
			const controller = new TrackingController({
				storage: client,
				logger,
				idleThresholdMs: () => getSettings().idleThresholdSeconds * 1000,
				checkIntervalMs: CHECK_INTERVAL_MS,
				checkpointIntervalMs: CHECKPOINT_INTERVAL_MS,
				platform: mapPlatform(process.platform),
				ownerProvider,
				onSessionStarted: () => {
					// Another window may have persisted sessions while this one was inactive; a new
					// session is the first user action here, so reload the shared database now.
					void statusBar?.refresh();
					panel?.refresh();
				},
				onSessionPersisted: () => {
					void statusBar?.refresh();
					panel?.refresh();
				},
				onWindowActivated: () => {
					// Another window may have persisted sessions in the shared database while
					// this one was inactive; pick them up immediately on return.
					void statusBar?.refresh();
					panel?.refresh();
				},
			});
			context.subscriptions.push({
				dispose: () => {
					void controller.dispose();
				},
			});
			controller.start();
			activeController = controller;
			const coordinator = createSyncCoordinator({
				getSettings,
				getServerUrl: () => getSettings().serverUrl,
				binding: syncBinding,
				state: syncState,
				storage: client,
				platform: mapPlatform(process.platform),
				ideName: 'VSCode',
				ideVersion: vscode.version,
				now: () => new Date(),
				logger,
			});
			const syncScheduler = createSyncScheduler({
				getSettings,
				syncOnce: async () => {
					const result = await coordinator.syncOnce();
					if (result.outcome === 'completed' || result.outcome === 'failed') {
						void statusBar?.refresh();
						panel?.refresh();
						settingsPanel.refresh();
					}
					return result;
				},
				logger,
			});
			scheduler = syncScheduler;
			activeScheduler = syncScheduler;
			const syncAutomation = createSyncAutomation({
				scheduler: syncScheduler,
				getSettings,
				resolveProjectName: resolveCurrentProjectName,
				onConfigurationChanged: (listener) => vscode.workspace.onDidChangeConfiguration(listener),
				onActiveEditorChanged: (listener) => vscode.window.onDidChangeActiveTextEditor(listener),
				logger,
			});
			automation = syncAutomation;
			context.subscriptions.push({
				dispose: () => {
					syncAutomation.dispose();
					if (automation === syncAutomation) {
						automation = undefined;
					}
					syncScheduler.dispose();
					if (activeScheduler === syncScheduler) {
						activeScheduler = undefined;
					}
				},
			});
			syncScheduler.start();
			state = { logger, client, initialization };
			logger.info('Tracking is active.');
		})
		.catch((error: unknown) => {
			storageStatus = error instanceof AppError ? { status: 'failed', code: error.code } : { status: 'failed' };
			logger.warn(`Tracking is disabled because the shared database could not be opened (${describeStorageFailure(error)}).`);
			state = { logger, client };
		});

	state = { logger, client, initialization };
	logger.info(`Code Time Tracker extension activated (VS Code ${vscode.version})`);
}

/** True when the extension currently has a running tracking controller. */
export function isTrackingActive(): boolean {
	return activeController !== undefined;
}

/** The database path activate() selected, when tracking was started. */
export function selectedDatabasePath(): string | undefined {
	return activeDatabasePath;
}

export async function deactivate(): Promise<void> {
	deactivating = true;
	activeDatabasePath = undefined;
	const scheduler = activeScheduler;
	activeScheduler = undefined;
	scheduler?.dispose();
	const statusBar = activeStatusBar;
	activeStatusBar = undefined;
	statusBar?.dispose();
	const panel = activePanel;
	activePanel = undefined;
	panel?.dispose();
	const settingsPanel = activeSettingsPanel;
	activeSettingsPanel = undefined;
	settingsPanel?.dispose();
	const current = state;
	state = undefined;
	if (!current) {
		return;
	}
	await withBudget(async () => {
		await current.initialization;
	}, DEACTIVATE_BUDGET_MS);
	const controller = activeController;
	activeController = undefined;
	await withBudget(async () => {
		await controller?.dispose();
	}, DEACTIVATE_BUDGET_MS);
	await withBudget(async () => {
		await current.client?.dispose();
	}, DEACTIVATE_BUDGET_MS);
}

/** Formats a storage failure without leaking local paths. */
function describeStorageFailure(error: unknown): string {
	return error instanceof AppError ? `${error.code}: ${error.message}` : 'unknown error';
}

/** Runs a task with a hard time budget so deactivation never hangs the host. */
async function withBudget(task: () => Promise<void>, budgetMs: number): Promise<void> {
	let timer: NodeJS.Timeout | undefined;
	try {
		await Promise.race([
			task(),
			new Promise<void>((resolve) => {
				timer = setTimeout(resolve, budgetMs);
				timer.unref();
			}),
		]);
	} catch {
		// A failed flush must not block deactivation; the checkpointed part of the session survives.
	} finally {
		clearTimeout(timer);
	}
}
