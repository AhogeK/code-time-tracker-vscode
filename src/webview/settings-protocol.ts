/**
 * Wire contract between the extension host and the settings webview: strict fail-closed parsing
 * for both directions and the shared message shapes.
 */
import { APP_ERROR_CODES, type AppErrorCode } from '../common/errors';
import { parseLocalDateTimeParts } from '../common/local-date-time';
import {
	SETTING_BOUNDS,
	STATUS_BAR_PERIODS,
	type ExtensionSettings,
	type StatusBarPeriod,
} from '../common/settings';

export const MAX_RESULT_MESSAGE_LENGTH = 300;
export const MAX_API_KEY_INPUT_LENGTH = 512;
export const MAX_SERVER_URL_INPUT_LENGTH = 2048;
export const MAX_KEY_PREFIX_LENGTH = 32;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const LOCAL_SECONDS_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
const KNOWN_CODES: ReadonlySet<string> = new Set(APP_ERROR_CODES);
const ACTION_VALUES: readonly SettingsAction[] = ['save', 'testConnection', 'bind', 'unbind', 'syncNow'];

export type SettingsAction = 'save' | 'testConnection' | 'bind' | 'unbind' | 'syncNow';
export type SettingsDeviceState = 'registered' | 'revoked' | null;

/** Messages the webview may send to the extension. */
export type SettingsWebviewMessage =
	| { readonly type: 'ready' }
	| { readonly type: 'refresh' }
	| { readonly type: 'saveSettings'; readonly settings: ExtensionSettings }
	| { readonly type: 'testConnection'; readonly serverUrl: string }
	| { readonly type: 'bindApiKey'; readonly apiKey: string }
	| { readonly type: 'unbindApiKey' }
	| { readonly type: 'syncNow' }
	| { readonly type: 'openApiKeysPage' }
	| { readonly type: 'openNativeSettings' };

export interface SettingsSyncState {
	readonly bound: boolean;
	readonly keyPrefix?: string;
	readonly deviceState: SettingsDeviceState;
	readonly lastSyncAt?: string;
	readonly lastErrorCode?: AppErrorCode;
}

export interface SettingsLimits {
	readonly idleThresholdSeconds: { readonly min: number; readonly max: number };
	readonly syncIntervalMinutes: { readonly min: number; readonly max: number };
	readonly serverUrlDefault: string;
	readonly apiKeysPageUrl: string;
}

export interface SettingsStatePayload {
	readonly settings: ExtensionSettings;
	readonly sync: SettingsSyncState;
	readonly pendingCount: number | null;
	readonly limits: SettingsLimits;
	readonly formRevision: number;
}

/** Messages the extension may send to the webview. */
export type SettingsExtensionMessage =
	| ({ readonly type: 'state' } & SettingsStatePayload)
	| {
			readonly type: 'result';
			readonly action: SettingsAction;
			readonly ok: boolean;
			readonly message: string;
	  }
	| { readonly type: 'busy'; readonly action: SettingsAction; readonly active: boolean };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
	const actual = Object.keys(record);
	return actual.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(record, key));
}

function hasOnlyKeys(
	record: Record<string, unknown>,
	required: readonly string[],
	optional: readonly string[],
): boolean {
	const keys = Object.keys(record);
	return (
		required.every((key) => Object.prototype.hasOwnProperty.call(record, key)) &&
		keys.every((key) => required.includes(key) || optional.includes(key))
	);
}

function isControlFreeString(value: unknown, maxLength: number): value is string {
	return typeof value === 'string' && value.length <= maxLength && !CONTROL_CHARS.test(value);
}

/**
 * Parses a settings object. `requireIntegerBounds` applies the save-settings integer rule; the
 * input text limits (length + control characters) harden webview→extension messages only, so a
 * configured state URL is never dropped by the extension→webview parser.
 */
function parseSettingsFields(
	value: unknown,
	requireIntegerBounds: boolean,
	enforceInputTextLimits: boolean,
): ExtensionSettings | null {
	if (
		!isPlainRecord(value) ||
		!hasExactKeys(value, [
			'serverUrl',
			'syncEnabled',
			'syncIntervalMinutes',
			'idleThresholdSeconds',
			'statusBarPeriod',
			'statusBarCurrentProjectOnly',
		])
	) {
		return null;
	}
	const {
		serverUrl,
		syncEnabled,
		syncIntervalMinutes,
		idleThresholdSeconds,
		statusBarPeriod,
		statusBarCurrentProjectOnly,
	} = value;
	if (typeof serverUrl !== 'string') {
		return null;
	}
	if (
		enforceInputTextLimits &&
		(serverUrl.length > MAX_SERVER_URL_INPUT_LENGTH || CONTROL_CHARS.test(serverUrl))
	) {
		return null;
	}
	const trimmedUrl = serverUrl.trim();
	if (typeof syncEnabled !== 'boolean' || typeof statusBarCurrentProjectOnly !== 'boolean') {
		return null;
	}
	if (
		typeof syncIntervalMinutes !== 'number' ||
		!Number.isFinite(syncIntervalMinutes) ||
		typeof idleThresholdSeconds !== 'number' ||
		!Number.isFinite(idleThresholdSeconds)
	) {
		return null;
	}
	if (
		syncIntervalMinutes < SETTING_BOUNDS.syncIntervalMinutes.min ||
		syncIntervalMinutes > SETTING_BOUNDS.syncIntervalMinutes.max ||
		idleThresholdSeconds < SETTING_BOUNDS.idleThresholdSeconds.min ||
		idleThresholdSeconds > SETTING_BOUNDS.idleThresholdSeconds.max
	) {
		return null;
	}
	if (
		requireIntegerBounds &&
		(!Number.isInteger(syncIntervalMinutes) || !Number.isInteger(idleThresholdSeconds))
	) {
		return null;
	}
	if (
		typeof statusBarPeriod !== 'string' ||
		!(STATUS_BAR_PERIODS as readonly string[]).includes(statusBarPeriod)
	) {
		return null;
	}
	return {
		serverUrl: trimmedUrl,
		syncEnabled,
		syncIntervalMinutes,
		idleThresholdSeconds,
		statusBarPeriod: statusBarPeriod as StatusBarPeriod,
		statusBarCurrentProjectOnly,
	};
}

function parseSyncState(value: unknown): SettingsSyncState | null {
	if (
		!isPlainRecord(value) ||
		!hasOnlyKeys(value, ['bound', 'deviceState'], ['keyPrefix', 'lastSyncAt', 'lastErrorCode'])
	) {
		return null;
	}
	const { bound, deviceState, keyPrefix, lastSyncAt, lastErrorCode } = value;
	if (typeof bound !== 'boolean') {
		return null;
	}
	if (!bound) {
		if (deviceState !== null) {
			return null;
		}
	} else if (deviceState !== 'registered' && deviceState !== 'revoked') {
		return null;
	}
	if (keyPrefix !== undefined) {
		if (
			typeof keyPrefix !== 'string' ||
			keyPrefix.length === 0 ||
			keyPrefix.length > MAX_KEY_PREFIX_LENGTH ||
			CONTROL_CHARS.test(keyPrefix)
		) {
			return null;
		}
	}
	if (lastSyncAt !== undefined) {
		if (
			typeof lastSyncAt !== 'string' ||
			!LOCAL_SECONDS_PATTERN.test(lastSyncAt) ||
			parseLocalDateTimeParts(lastSyncAt) === null
		) {
			return null;
		}
	}
	if (lastErrorCode !== undefined) {
		if (typeof lastErrorCode !== 'string' || !KNOWN_CODES.has(lastErrorCode)) {
			return null;
		}
	}
	return {
		bound,
		deviceState,
		...(keyPrefix === undefined ? {} : { keyPrefix }),
		...(lastSyncAt === undefined ? {} : { lastSyncAt }),
		...(lastErrorCode === undefined ? {} : { lastErrorCode: lastErrorCode as AppErrorCode }),
	};
}

function parseBounds(value: unknown): { readonly min: number; readonly max: number } | null {
	if (!isPlainRecord(value) || !hasExactKeys(value, ['min', 'max'])) {
		return null;
	}
	const { min, max } = value;
	if (typeof min !== 'number' || !Number.isSafeInteger(min) || min < 0) {
		return null;
	}
	if (typeof max !== 'number' || !Number.isSafeInteger(max) || max < min) {
		return null;
	}
	return { min, max };
}

function parseLimits(value: unknown): SettingsLimits | null {
	if (
		!isPlainRecord(value) ||
		!hasExactKeys(value, [
			'idleThresholdSeconds',
			'syncIntervalMinutes',
			'serverUrlDefault',
			'apiKeysPageUrl',
		])
	) {
		return null;
	}
	const idleBounds = parseBounds(value.idleThresholdSeconds);
	const intervalBounds = parseBounds(value.syncIntervalMinutes);
	if (idleBounds === null || intervalBounds === null) {
		return null;
	}
	if (
		!isControlFreeString(value.serverUrlDefault, MAX_SERVER_URL_INPUT_LENGTH) ||
		value.serverUrlDefault.length === 0 ||
		!isControlFreeString(value.apiKeysPageUrl, MAX_SERVER_URL_INPUT_LENGTH) ||
		value.apiKeysPageUrl.length === 0
	) {
		return null;
	}
	return {
		idleThresholdSeconds: idleBounds,
		syncIntervalMinutes: intervalBounds,
		serverUrlDefault: value.serverUrlDefault,
		apiKeysPageUrl: value.apiKeysPageUrl,
	};
}

/** Validates a webview request strictly, else null. */
export function parseSettingsWebviewMessage(value: unknown): SettingsWebviewMessage | null {
	if (!isPlainRecord(value) || typeof value.type !== 'string') {
		return null;
	}
	switch (value.type) {
		case 'ready':
		case 'refresh':
		case 'unbindApiKey':
		case 'syncNow':
		case 'openApiKeysPage':
		case 'openNativeSettings':
			return hasExactKeys(value, ['type']) ? { type: value.type } : null;
		case 'saveSettings': {
			if (!hasExactKeys(value, ['type', 'settings'])) {
				return null;
			}
			const settings = parseSettingsFields(value.settings, true, true);
			return settings === null ? null : { type: 'saveSettings', settings };
		}
		case 'testConnection': {
			if (!hasExactKeys(value, ['type', 'serverUrl']) || typeof value.serverUrl !== 'string') {
				return null;
			}
			if (
				value.serverUrl.length > MAX_SERVER_URL_INPUT_LENGTH ||
				CONTROL_CHARS.test(value.serverUrl)
			) {
				return null;
			}
			const serverUrl = value.serverUrl.trim();
			if (serverUrl.length === 0) {
				return null;
			}
			return { type: 'testConnection', serverUrl };
		}
		case 'bindApiKey': {
			if (!hasExactKeys(value, ['type', 'apiKey']) || typeof value.apiKey !== 'string') {
				return null;
			}
			if (CONTROL_CHARS.test(value.apiKey)) {
				return null;
			}
			const apiKey = value.apiKey.trim();
			if (apiKey.length === 0 || apiKey.length > MAX_API_KEY_INPUT_LENGTH) {
				return null;
			}
			return { type: 'bindApiKey', apiKey };
		}
		default:
			return null;
	}
}

/** Validates an extension message strictly (fail-closed), else null. */
export function parseSettingsExtensionMessage(value: unknown): SettingsExtensionMessage | null {
	if (!isPlainRecord(value) || typeof value.type !== 'string') {
		return null;
	}
	switch (value.type) {
		case 'state': {
			if (
				!hasExactKeys(value, ['type', 'settings', 'sync', 'pendingCount', 'limits', 'formRevision'])
			) {
				return null;
			}
			const settings = parseSettingsFields(value.settings, false, false);
			const sync = parseSyncState(value.sync);
			const limits = parseLimits(value.limits);
			if (settings === null || sync === null || limits === null) {
				return null;
			}
			const pendingCount = value.pendingCount;
			if (
				pendingCount !== null &&
				(typeof pendingCount !== 'number' || !Number.isSafeInteger(pendingCount) || pendingCount < 0)
			) {
				return null;
			}
			const formRevision = value.formRevision;
			if (
				typeof formRevision !== 'number' ||
				!Number.isSafeInteger(formRevision) ||
				formRevision < 0
			) {
				return null;
			}
			return { type: 'state', settings, sync, pendingCount, limits, formRevision };
		}
		case 'result': {
			if (!hasExactKeys(value, ['type', 'action', 'ok', 'message'])) {
				return null;
			}
			const { action, ok, message } = value;
			if (typeof action !== 'string' || !(ACTION_VALUES as readonly string[]).includes(action)) {
				return null;
			}
			if (typeof ok !== 'boolean' || typeof message !== 'string') {
				return null;
			}
			if (
				message.length === 0 ||
				message.length > MAX_RESULT_MESSAGE_LENGTH ||
				CONTROL_CHARS.test(message)
			) {
				return null;
			}
			return { type: 'result', action: action as SettingsAction, ok, message };
		}
		case 'busy': {
			if (!hasExactKeys(value, ['type', 'action', 'active'])) {
				return null;
			}
			const { action, active } = value;
			if (typeof action !== 'string' || !(ACTION_VALUES as readonly string[]).includes(action)) {
				return null;
			}
			if (typeof active !== 'boolean') {
				return null;
			}
			return { type: 'busy', action: action as SettingsAction, active };
		}
		default:
			return null;
	}
}

/** Bounds an action result message to 300 control-free characters for the wire and the UI. */
export function boundResultMessage(message: string): string {
	const flattened = message.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
	const bounded = Array.from(flattened).slice(0, MAX_RESULT_MESSAGE_LENGTH).join('').trim();
	return bounded.length === 0 ? 'The request could not be completed.' : bounded;
}
