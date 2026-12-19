export const CONFIG_SECTION = 'codeTimeTracker';

/** Public ctt-server base URL, mirroring the JetBrains plugin's generated default. */
export const DEFAULT_SERVER_URL = 'https://ctt.ahogek.com/ctt-server';

/** Public ctt-web API keys page, mirroring the JetBrains plugin's generated web console URL. */
export const API_KEYS_PAGE_URL = 'https://ctt.ahogek.com/settings/api-keys';

export type StatusBarPeriod = 'total' | 'today' | 'thisWeek' | 'thisMonth' | 'thisYear';

export const STATUS_BAR_PERIODS: readonly StatusBarPeriod[] = ['total', 'today', 'thisWeek', 'thisMonth', 'thisYear'];

export const SETTING_KEYS = {
	idleThresholdSeconds: 'tracking.idleThresholdSeconds',
	syncEnabled: 'sync.enabled',
	serverUrl: 'sync.serverUrl',
	syncIntervalMinutes: 'sync.intervalMinutes',
	statusBarPeriod: 'statusBar.period',
	statusBarCurrentProjectOnly: 'statusBar.currentProjectOnly',
} as const;

export const SETTING_BOUNDS = {
	idleThresholdSeconds: { min: 10, max: 3600 },
	syncIntervalMinutes: { min: 0, max: 1440 },
} as const;

export interface ExtensionSettings {
	readonly idleThresholdSeconds: number;
	readonly syncEnabled: boolean;
	readonly serverUrl: string;
	readonly syncIntervalMinutes: number;
	readonly statusBarPeriod: StatusBarPeriod;
	readonly statusBarCurrentProjectOnly: boolean;
}

export const DEFAULT_SETTINGS: ExtensionSettings = Object.freeze({
	idleThresholdSeconds: 60,
	syncEnabled: false,
	serverUrl: DEFAULT_SERVER_URL,
	syncIntervalMinutes: 5,
	statusBarPeriod: 'today',
	statusBarCurrentProjectOnly: false,
});

export type SettingReader = (key: string) => unknown;

function readNumber(value: unknown, fallback: number, bounds: { readonly min: number; readonly max: number }): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return fallback;
	}
	return Math.min(bounds.max, Math.max(bounds.min, value));
}

function readBoolean(value: unknown, fallback: boolean): boolean {
	return typeof value === 'boolean' ? value : fallback;
}

function readServerUrl(value: unknown): string {
	return typeof value === 'string' ? value.trim() : DEFAULT_SETTINGS.serverUrl;
}

function readPeriod(value: unknown): StatusBarPeriod {
	return typeof value === 'string' && (STATUS_BAR_PERIODS as readonly string[]).includes(value)
		? (value as StatusBarPeriod)
		: DEFAULT_SETTINGS.statusBarPeriod;
}

/** Resolves user settings defensively: malformed values fall back instead of breaking tracking. */
export function resolveSettings(read: SettingReader): ExtensionSettings {
	return {
		idleThresholdSeconds: readNumber(
			read(SETTING_KEYS.idleThresholdSeconds),
			DEFAULT_SETTINGS.idleThresholdSeconds,
			SETTING_BOUNDS.idleThresholdSeconds,
		),
		syncEnabled: readBoolean(read(SETTING_KEYS.syncEnabled), DEFAULT_SETTINGS.syncEnabled),
		serverUrl: readServerUrl(read(SETTING_KEYS.serverUrl)),
		syncIntervalMinutes: readNumber(
			read(SETTING_KEYS.syncIntervalMinutes),
			DEFAULT_SETTINGS.syncIntervalMinutes,
			SETTING_BOUNDS.syncIntervalMinutes,
		),
		statusBarPeriod: readPeriod(read(SETTING_KEYS.statusBarPeriod)),
		statusBarCurrentProjectOnly: readBoolean(
			read(SETTING_KEYS.statusBarCurrentProjectOnly),
			DEFAULT_SETTINGS.statusBarCurrentProjectOnly,
		),
	};
}
