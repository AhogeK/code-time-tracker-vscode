import {
	SETTING_BOUNDS,
	STATUS_BAR_PERIODS,
	type ExtensionSettings,
} from '../common/settings';
import { canonicalizeServerUrl } from '../sync/server-url';

export const INVALID_SERVER_URL_MESSAGE =
	'Enter a valid server address (https is required except for localhost).';
export const INVALID_SYNC_INTERVAL_MESSAGE = `Sync interval must be a whole number between ${SETTING_BOUNDS.syncIntervalMinutes.min} and ${SETTING_BOUNDS.syncIntervalMinutes.max} minutes.`;
export const INVALID_IDLE_THRESHOLD_MESSAGE = `Idle threshold must be a whole number between ${SETTING_BOUNDS.idleThresholdSeconds.min} and ${SETTING_BOUNDS.idleThresholdSeconds.max} seconds.`;
export const INVALID_STATUS_BAR_PERIOD_MESSAGE = 'Choose a valid status bar period.';
export const INVALID_SETTINGS_MESSAGE = 'The settings are invalid.';
export const PASTE_API_KEY_FIRST_MESSAGE = 'Paste the API key first.';

export const SETTINGS_SAVED_MESSAGE = 'Settings saved.';
export const BIND_SUCCESS_MESSAGE = 'API key bound successfully.';
export const UNBIND_SUCCESS_MESSAGE = 'API key removed.';
export const SYNC_COMPLETED_MESSAGE = 'Sync completed.';
export const SYNC_BUSY_MESSAGE = 'A sync is already in progress.';
export const SYNC_NOW_GATE_MESSAGE = 'Bind an API key and enable synchronization first.';
export const SERVER_REACHABLE_MESSAGE = 'Server is reachable.';

export type SettingsValidationResult =
	| { readonly ok: true; readonly value: ExtensionSettings }
	| { readonly ok: false; readonly message: string };

/**
 * Validates a settings form draft before any configuration write and returns the normalized
 * value (server URL canonicalized without a trailing slash). The first failure wins.
 */
export function validateSettingsDraft(draft: ExtensionSettings): SettingsValidationResult {
	const server = canonicalizeServerUrl(draft.serverUrl);
	if (!server.ok) {
		return { ok: false, message: INVALID_SERVER_URL_MESSAGE };
	}
	if (
		typeof draft.syncIntervalMinutes !== 'number' ||
		!Number.isInteger(draft.syncIntervalMinutes) ||
		draft.syncIntervalMinutes < SETTING_BOUNDS.syncIntervalMinutes.min ||
		draft.syncIntervalMinutes > SETTING_BOUNDS.syncIntervalMinutes.max
	) {
		return { ok: false, message: INVALID_SYNC_INTERVAL_MESSAGE };
	}
	if (
		typeof draft.idleThresholdSeconds !== 'number' ||
		!Number.isInteger(draft.idleThresholdSeconds) ||
		draft.idleThresholdSeconds < SETTING_BOUNDS.idleThresholdSeconds.min ||
		draft.idleThresholdSeconds > SETTING_BOUNDS.idleThresholdSeconds.max
	) {
		return { ok: false, message: INVALID_IDLE_THRESHOLD_MESSAGE };
	}
	if (
		typeof draft.statusBarPeriod !== 'string' ||
		!(STATUS_BAR_PERIODS as readonly string[]).includes(draft.statusBarPeriod)
	) {
		return { ok: false, message: INVALID_STATUS_BAR_PERIOD_MESSAGE };
	}
	if (typeof draft.syncEnabled !== 'boolean' || typeof draft.statusBarCurrentProjectOnly !== 'boolean') {
		return { ok: false, message: INVALID_SETTINGS_MESSAGE };
	}
	return {
		ok: true,
		value: {
			serverUrl: server.value.baseUrl,
			syncEnabled: draft.syncEnabled,
			syncIntervalMinutes: draft.syncIntervalMinutes,
			idleThresholdSeconds: draft.idleThresholdSeconds,
			statusBarPeriod: draft.statusBarPeriod,
			statusBarCurrentProjectOnly: draft.statusBarCurrentProjectOnly,
		},
	};
}

/**
 * Raised by an injected panel action when the storage or sync binding is not available yet.
 * Its message is a fixed extension string, never raw error text, and is safe to surface.
 */
export class SettingsActionUnavailableError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SettingsActionUnavailableError';
	}
}
