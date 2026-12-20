import { parseLocalDateTimeParts } from '../common/local-date-time';
import { STATUS_BAR_PERIODS, type StatusBarPeriod } from '../common/settings';
import { publicMessageForCode } from '../ui/public-errors';
import { STATUS_BAR_PERIOD_LABELS } from '../ui/status-bar-model';
import type { AppErrorCode } from '../common/errors';
import type { SettingsDeviceState } from './settings-protocol';

export const SETTINGS_TITLE = 'Code Time Tracker Settings';
export const TRANSIENT_STATUS_MS = 5_000;

export const SETTINGS_LABELS = {
	title: SETTINGS_TITLE,
	syncHeading: 'Sync',
	serverAddress: 'Server address',
	testConnectionButton: 'Test connection',
	enableSynchronization: 'Enable synchronization',
	apiKey: 'API key',
	getApiKeyButton: 'Get an API key',
	pasteApiKey: 'Or paste an API key',
	bindButton: 'Bind pasted API key',
	unbindButton: 'Unbind API key',
	helpNote:
		'Keys are stored in VS Code SecretStorage and used with the SYNC scope. Create one at ctt-web → Settings → API keys.',
	syncInterval: 'Sync interval (min)',
	syncNowButton: 'Sync now',
	trackingHeading: 'Tracking',
	idleThreshold: 'Idle threshold (seconds)',
	statusBarHeading: 'Status bar',
	period: 'Period',
	currentProjectOnly: "Show only the current project's time",
	saveButton: 'Save',
	resetButton: 'Reset',
	openNativeSettingsButton: 'Open VS Code Settings',
} as const;

const LOCAL_SECONDS_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

/** Visible API key binding line. */
export function formatApiKeyStatus(bound: boolean, keyPrefix?: string): string {
	if (!bound) {
		return 'Not bound';
	}
	return keyPrefix === undefined || keyPrefix.length === 0 ? 'Bound' : `Bound (${keyPrefix}…)`;
}

export interface DevicePillState {
	readonly text: string;
	readonly tone: 'ok' | 'error';
}

/** Device pill shown only while a key is bound; unbound state has no device pill. */
export function buildDevicePill(bound: boolean, deviceState: SettingsDeviceState): DevicePillState | null {
	if (!bound || deviceState === null) {
		return null;
	}
	if (deviceState === 'revoked') {
		return { text: 'Device revoked — re-bind or sync to re-register', tone: 'error' };
	}
	return { text: 'Device registered', tone: 'ok' };
}

/** Formats a canonical local timestamp (`yyyy-MM-ddTHH:mm:ss`) for the sync row. */
export function formatSyncTimestamp(lastSyncAt: string | undefined): string {
	if (
		lastSyncAt === undefined ||
		!LOCAL_SECONDS_PATTERN.test(lastSyncAt) ||
		parseLocalDateTimeParts(lastSyncAt) === null
	) {
		return 'Never';
	}
	return lastSyncAt.replace('T', ' ');
}

export interface SyncStatusRow {
	readonly text: string;
	readonly hasError: boolean;
}

/** Builds the live sync status row (`Last sync`, `Pending`, optional `Last error`). */
export function buildSyncStatusRow(input: {
	readonly pendingCount: number | null;
	readonly lastSyncAt?: string;
	readonly lastErrorCode?: AppErrorCode;
}): SyncStatusRow {
	const parts = [`Last sync: ${formatSyncTimestamp(input.lastSyncAt)}`];
	parts.push(`Pending: ${input.pendingCount === null ? '—' : String(input.pendingCount)}`);
	let hasError = false;
	if (input.lastErrorCode !== undefined) {
		parts.push(`Last error: ${publicMessageForCode(input.lastErrorCode)}`);
		hasError = true;
	}
	return { text: parts.join(' • '), hasError };
}

/** Visible result text; errors carry an explicit text prefix instead of relying on colour. */
export function formatResultText(ok: boolean, message: string): string {
	return ok ? message : `Error: ${message}`;
}

export interface PeriodOption {
	readonly value: StatusBarPeriod;
	readonly label: string;
}

export function buildPeriodOptions(): readonly PeriodOption[] {
	return STATUS_BAR_PERIODS.map((value) => ({ value, label: STATUS_BAR_PERIOD_LABELS[value] }));
}

/** True when the incoming state revision requires repopulating the form inputs. */
export function shouldPopulateForm(
	appliedRevision: number | undefined,
	incomingRevision: number,
): boolean {
	return appliedRevision !== incomingRevision;
}

export interface SyncEnabledReconciliation {
	readonly draftValue: boolean;
	readonly previousPersisted: boolean;
	readonly nextPersisted: boolean;
}

/**
 * Reconciles the "Enable synchronization" checkbox when a state push does not repopulate the
 * form: a clean checkbox follows the persisted value (for example after bind/unbind), while an
 * unsaved user toggle is preserved.
 */
export function reconcilePersistedSyncEnabled(input: SyncEnabledReconciliation): boolean {
	return input.draftValue === input.previousPersisted ? input.nextPersisted : input.draftValue;
}

export interface StatusTimerScheduler {
	setTimeout(callback: () => void, delayMs: number): unknown;
	clearTimeout(handle: unknown): void;
}

/** One-shot auto-clear timer: a new message cancels the old timer, cancel() disposes it. */
export class TransientStatusTimer {
	private handle: unknown;
	private active = false;
	private readonly scheduler: StatusTimerScheduler;
	private readonly delayMs: number;

	constructor(scheduler: StatusTimerScheduler, delayMs: number = TRANSIENT_STATUS_MS) {
		this.scheduler = scheduler;
		this.delayMs = delayMs;
	}

	get pending(): boolean {
		return this.active;
	}

	schedule(onClear: () => void): void {
		this.cancel();
		this.active = true;
		this.handle = this.scheduler.setTimeout(() => {
			this.handle = undefined;
			this.active = false;
			onClear();
		}, this.delayMs);
	}

	cancel(): void {
		if (this.handle !== undefined) {
			this.scheduler.clearTimeout(this.handle);
			this.handle = undefined;
		}
		this.active = false;
	}
}
