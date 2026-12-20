import { randomBytes } from 'crypto';
import {
	API_KEYS_PAGE_URL,
	DEFAULT_SERVER_URL,
	SETTING_BOUNDS,
	type ExtensionSettings,
} from '../common/settings';
import { PROBE_NOT_CTT_SERVER_MESSAGE, type ProbePublicConfigResult } from '../sync/api';
import type { SyncStatus } from '../sync/binding';
import type { SyncRunResult } from '../sync/coordinator';
import { canonicalizeServerUrl, type CanonicalServerUrl } from '../sync/server-url';
import { projectPublicFailure, publicMessageForCode } from './public-errors';
import {
	BIND_SUCCESS_MESSAGE,
	INVALID_SERVER_URL_MESSAGE,
	SERVER_REACHABLE_MESSAGE,
	SETTINGS_SAVED_MESSAGE,
	SettingsActionUnavailableError,
	SYNC_BUSY_MESSAGE,
	SYNC_COMPLETED_MESSAGE,
	SYNC_NOW_GATE_MESSAGE,
	UNBIND_SUCCESS_MESSAGE,
	validateSettingsDraft,
} from './settings-actions';
import { buildSettingsHtml } from './settings-html';
import { describeSyncStatus } from './sync-status-model';
import type { DisposableLike, PanelSurface } from './webview-surface';
import {
	boundResultMessage,
	parseSettingsWebviewMessage,
	type SettingsAction,
	type SettingsDeviceState,
	type SettingsExtensionMessage,
	type SettingsStatePayload,
	type SettingsSyncState,
} from '../webview/settings-protocol';

export const SETTINGS_PANEL_TITLE = 'Code Time Tracker Settings';
export const SETTINGS_PANEL_VIEW_TYPE = 'codeTimeTracker.settings';

export type SettingsPanelSurface = PanelSurface<SettingsExtensionMessage>;

export interface SettingsPanelControllerOptions {
	readonly createSurface: () => SettingsPanelSurface;
	readonly getSettings: () => ExtensionSettings;
	readonly saveSettings: (next: ExtensionSettings) => Promise<void>;
	readonly probeServer: (server: CanonicalServerUrl) => Promise<ProbePublicConfigResult>;
	readonly getSyncStatus: () => Promise<SyncStatus | undefined>;
	readonly getPendingCount: () => Promise<number | null>;
	readonly bindApiKey: (apiKey: string) => Promise<void>;
	readonly confirmUnbind: () => Promise<boolean>;
	readonly unbindApiKey: () => Promise<void>;
	readonly runSyncNow: () => Promise<SyncRunResult>;
	readonly openExternal: (url: string) => Promise<void>;
	readonly openNativeSettings: () => Promise<void>;
	readonly onDebug?: (message: string) => void;
	readonly nonceFactory?: () => string;
}

type SettingsSnapshot = Omit<SettingsStatePayload, 'formRevision'>;

interface ActionOutcome {
	readonly ok: boolean;
	readonly message: string;
	readonly canceled?: boolean;
	readonly bumpFormRevision?: boolean;
}

/**
 * Owns the singleton settings webview panel: nonce/CSP document, typed message handshake,
 * single-flight actions with busy notifications, formRevision-gated state pushes and idempotent
 * disposal.
 */
export class SettingsPanelController {
	private surface: SettingsPanelSurface | undefined;
	private messageSubscription: DisposableLike | undefined;
	private disposeSubscription: DisposableLike | undefined;
	private generation = 0;
	private stateToken = 0;
	private inFlight = false;
	private disposed = false;
	private formRevision = 0;
	private initialStateRevisionBumped = false;
	private readonly nonceFactory: () => string;

	constructor(private readonly options: SettingsPanelControllerOptions) {
		this.nonceFactory = options.nonceFactory ?? (() => randomBytes(16).toString('base64url'));
	}

	/** Opens the panel, or reveals the existing one and pushes a fresh state. */
	open(): void {
		if (this.disposed) {
			return;
		}
		if (this.surface !== undefined) {
			this.surface.reveal();
			void this.pushState(this.surface);
			return;
		}
		const surface = this.options.createSurface();
		this.surface = surface;
		this.generation += 1;
		this.inFlight = false;
		this.messageSubscription = surface.onDidReceiveMessage((raw) => this.handleMessage(surface, raw));
		this.disposeSubscription = surface.onDidDispose(() => this.handleSurfaceDisposed(surface));
		const nonce = this.nonceFactory();
		const html = buildSettingsHtml({
			cspSource: surface.cspSource,
			nonce,
			scriptUri: surface.scriptUri,
			styleUri: surface.styleUri,
			title: SETTINGS_PANEL_TITLE,
		});
		surface.setHtml(html);
	}

	/** Pushes fresh state to the open panel without bumping formRevision; a no-op when closed. */
	refresh(): void {
		if (this.surface !== undefined && !this.disposed) {
			void this.pushState(this.surface);
		}
	}

	/** Releases the panel and ignores any late async results. Idempotent. */
	dispose(): void {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		this.generation += 1;
		this.stateToken += 1;
		this.inFlight = false;
		const surface = this.surface;
		this.surface = undefined;
		this.messageSubscription?.dispose();
		this.messageSubscription = undefined;
		this.disposeSubscription?.dispose();
		this.disposeSubscription = undefined;
		surface?.dispose();
	}

	private isCurrent(surface: SettingsPanelSurface, generation: number): boolean {
		return !this.disposed && this.surface === surface && this.generation === generation;
	}

	private handleMessage(surface: SettingsPanelSurface, raw: unknown): void {
		if (!this.isCurrent(surface, this.generation)) {
			return;
		}
		const message = parseSettingsWebviewMessage(raw);
		if (message === null) {
			this.options.onDebug?.('Ignored an invalid settings webview message.');
			return;
		}
		switch (message.type) {
			case 'ready':
				if (!this.initialStateRevisionBumped) {
					this.formRevision += 1;
					this.initialStateRevisionBumped = true;
				}
				void this.pushState(surface);
				break;
			case 'refresh':
				void this.pushState(surface, { bumpFormRevision: true });
				break;
			case 'saveSettings':
				void this.runAction(surface, 'save', () => this.performSave(message.settings));
				break;
			case 'testConnection':
				void this.runAction(surface, 'testConnection', () => this.performTestConnection(message.serverUrl));
				break;
			case 'bindApiKey':
				void this.runAction(surface, 'bind', () => this.performBind(message.apiKey));
				break;
			case 'unbindApiKey':
				void this.runAction(surface, 'unbind', () => this.performUnbind());
				break;
			case 'syncNow':
				void this.runAction(surface, 'syncNow', () => this.performSyncNow());
				break;
			case 'openApiKeysPage':
				void this.performOpenExternal(API_KEYS_PAGE_URL);
				break;
			case 'openNativeSettings':
				void this.performOpenNativeSettings();
				break;
		}
	}

	private async performSave(next: ExtensionSettings): Promise<ActionOutcome> {
		const validation = validateSettingsDraft(next);
		if (!validation.ok) {
			return { ok: false, message: validation.message };
		}
		await this.options.saveSettings(validation.value);
		return { ok: true, message: SETTINGS_SAVED_MESSAGE, bumpFormRevision: true };
	}

	private async performTestConnection(serverUrl: string): Promise<ActionOutcome> {
		const canonical = canonicalizeServerUrl(serverUrl);
		if (!canonical.ok) {
			return { ok: false, message: INVALID_SERVER_URL_MESSAGE };
		}
		const result = await this.options.probeServer(canonical.value);
		if (result.ok) {
			return { ok: true, message: SERVER_REACHABLE_MESSAGE };
		}
		if (result.reason === 'proxy') {
			return { ok: false, message: publicMessageForCode('SYNC_PROXY_UNSUPPORTED') };
		}
		if (result.reason === 'network') {
			return { ok: false, message: publicMessageForCode('SYNC_NETWORK') };
		}
		return { ok: false, message: PROBE_NOT_CTT_SERVER_MESSAGE };
	}

	private async performBind(apiKey: string): Promise<ActionOutcome> {
		await this.options.bindApiKey(apiKey);
		return { ok: true, message: BIND_SUCCESS_MESSAGE, bumpFormRevision: true };
	}

	private async performUnbind(): Promise<ActionOutcome> {
		if (!(await this.options.confirmUnbind())) {
			return { ok: false, message: '', canceled: true };
		}
		await this.options.unbindApiKey();
		return { ok: true, message: UNBIND_SUCCESS_MESSAGE, bumpFormRevision: true };
	}

	private async performSyncNow(): Promise<ActionOutcome> {
		const settings = this.options.getSettings();
		const status = await this.readSyncStatus();
		if (!settings.syncEnabled || status?.bound !== true) {
			return { ok: false, message: SYNC_NOW_GATE_MESSAGE };
		}
		const result = await this.options.runSyncNow();
		if (result.outcome === 'completed') {
			return { ok: true, message: SYNC_COMPLETED_MESSAGE };
		}
		if (result.outcome === 'failed') {
			return { ok: false, message: projectPublicFailure(result.error).message };
		}
		if (result.reason === 'busy') {
			return { ok: false, message: SYNC_BUSY_MESSAGE };
		}
		return { ok: false, message: SYNC_NOW_GATE_MESSAGE };
	}

	private async performOpenExternal(url: string): Promise<void> {
		try {
			await this.options.openExternal(url);
		} catch {
			this.options.onDebug?.('Could not open the external settings page.');
		}
	}

	private async performOpenNativeSettings(): Promise<void> {
		try {
			await this.options.openNativeSettings();
		} catch {
			this.options.onDebug?.('Could not open the native settings editor.');
		}
	}

	private actionFailureOutcome(error: unknown): ActionOutcome {
		if (error instanceof SettingsActionUnavailableError) {
			return { ok: false, message: error.message };
		}
		return { ok: false, message: projectPublicFailure(error).message };
	}

	private async runAction(
		surface: SettingsPanelSurface,
		action: SettingsAction,
		task: () => Promise<ActionOutcome>,
	): Promise<void> {
		if (!this.isCurrent(surface, this.generation)) {
			return;
		}
		if (this.inFlight) {
			this.options.onDebug?.('Ignored a settings action while another action is running.');
			return;
		}
		const generation = this.generation;
		this.inFlight = true;
		surface.postMessage({ type: 'busy', action, active: true });
		let outcome: ActionOutcome;
		try {
			outcome = await task();
		} catch (error: unknown) {
			outcome = this.actionFailureOutcome(error);
		}
		if (!this.isCurrent(surface, generation)) {
			return;
		}
		try {
			if (outcome.canceled !== true) {
				surface.postMessage({
					type: 'result',
					action,
					ok: outcome.ok,
					message: boundResultMessage(outcome.message),
				});
				await this.pushState(
					surface,
					outcome.bumpFormRevision === true ? { bumpFormRevision: true } : {},
				);
			}
		} finally {
			this.inFlight = false;
			if (this.isCurrent(surface, generation)) {
				surface.postMessage({ type: 'busy', action, active: false });
			}
		}
	}

	private async readSyncStatus(): Promise<SyncStatus | undefined> {
		try {
			return await this.options.getSyncStatus();
		} catch {
			this.options.onDebug?.('Could not read the sync status.');
			return undefined;
		}
	}

	private async readPendingCount(): Promise<number | null> {
		try {
			const count = await this.options.getPendingCount();
			if (count === null) {
				return null;
			}
			return Number.isSafeInteger(count) && count >= 0 ? count : null;
		} catch {
			this.options.onDebug?.('Could not read the pending session count.');
			return null;
		}
	}

	private async buildState(): Promise<SettingsSnapshot> {
		const settings = this.options.getSettings();
		const [status, pendingCount] = await Promise.all([
			this.readSyncStatus(),
			this.readPendingCount(),
		]);
		const summary = describeSyncStatus({
			syncEnabled: settings.syncEnabled,
			bound: status?.bound === true,
			...(status?.lastSyncAt === undefined ? {} : { lastSyncAt: status.lastSyncAt }),
			...(status?.lastError === undefined
				? {}
				: {
						lastError: {
							code: status.lastError.code,
							...(status.lastError.traceId === undefined
								? {}
								: { traceId: status.lastError.traceId }),
						},
					}),
		});
		const bound = status?.bound === true;
		const deviceState: SettingsDeviceState = bound
			? summary.deviceState === 'revoked'
				? 'revoked'
				: 'registered'
			: null;
		const sync: SettingsSyncState = {
			bound,
			...(bound && status?.apiKeyPrefix !== undefined ? { keyPrefix: status.apiKeyPrefix } : {}),
			deviceState,
			...(summary.lastSyncAt === undefined ? {} : { lastSyncAt: summary.lastSyncAt }),
			...(summary.error === undefined ? {} : { lastErrorCode: summary.error.code }),
		};
		return {
			settings: {
				idleThresholdSeconds: settings.idleThresholdSeconds,
				syncEnabled: settings.syncEnabled,
				serverUrl: settings.serverUrl,
				syncIntervalMinutes: settings.syncIntervalMinutes,
				statusBarPeriod: settings.statusBarPeriod,
				statusBarCurrentProjectOnly: settings.statusBarCurrentProjectOnly,
			},
			sync,
			pendingCount,
			limits: {
				idleThresholdSeconds: {
					min: SETTING_BOUNDS.idleThresholdSeconds.min,
					max: SETTING_BOUNDS.idleThresholdSeconds.max,
				},
				syncIntervalMinutes: {
					min: SETTING_BOUNDS.syncIntervalMinutes.min,
					max: SETTING_BOUNDS.syncIntervalMinutes.max,
				},
				serverUrlDefault: DEFAULT_SERVER_URL,
				apiKeysPageUrl: API_KEYS_PAGE_URL,
			},
		};
	}

	private async pushState(
		surface: SettingsPanelSurface,
		options: { readonly bumpFormRevision?: boolean } = {},
	): Promise<void> {
		if (!this.isCurrent(surface, this.generation)) {
			return;
		}
		if (options.bumpFormRevision === true) {
			this.formRevision += 1;
		}
		const revision = this.formRevision;
		const token = ++this.stateToken;
		const generation = this.generation;
		let snapshot: SettingsSnapshot;
		try {
			snapshot = await this.buildState();
		} catch {
			this.options.onDebug?.('Could not build the settings state.');
			return;
		}
		if (!this.isCurrent(surface, generation) || token !== this.stateToken) {
			return;
		}
		surface.postMessage({ type: 'state', ...snapshot, formRevision: revision });
	}

	private handleSurfaceDisposed(surface: SettingsPanelSurface): void {
		if (this.surface !== surface) {
			return;
		}
		this.generation += 1;
		this.stateToken += 1;
		this.inFlight = false;
		this.surface = undefined;
		this.messageSubscription?.dispose();
		this.messageSubscription = undefined;
		this.disposeSubscription?.dispose();
		this.disposeSubscription = undefined;
	}
}
