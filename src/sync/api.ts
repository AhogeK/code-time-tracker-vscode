import {
	createSyncHttpClient,
	SyncHttpError,
	type SyncHttpClientOptions,
} from './http';
import type { CanonicalServerUrl } from './server-url';
import type {
	SyncChange,
	SyncChangeOp,
	SyncPullRequest,
	SyncPullResponse,
	SyncPushRequest,
	SyncPushResponse,
} from './types';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SYNC_ENDPOINTS = {
	currentUser: '/api/v1/users/me',
	registerDevice: '/api/v1/devices',
	pull: '/api/v1/sync/pull',
	push: '/api/v1/sync/push',
} as const;

export const PUBLIC_CONFIG_PATH = '/api/v1/config/public';
export const PROBE_NOT_CTT_SERVER_MESSAGE = 'The server did not answer like a ctt-server.';

export interface PublicConfig {
	readonly termsVersion: string;
	readonly captchaSiteKey: string;
}

export type ProbePublicConfigResult =
	| { readonly ok: true }
	| { readonly ok: false; readonly reason: 'proxy' | 'network' | 'not-ctt-server' };

export type ProbePublicConfigOptions = Pick<
	SyncHttpClientOptions,
	'fetchImpl' | 'httpProxy' | 'environment' | 'timeoutMs' | 'maxRetries' | 'now' | 'sleep'
>;

export interface CurrentUser {
	readonly id: string;
}

export interface RegisterDeviceRequest {
	readonly deviceId: string;
	readonly deviceName: string;
	readonly platform: string;
	readonly ideName: string;
	readonly ideVersion: string;
	readonly appVersion: string;
}

export interface RegisteredDevice {
	readonly id: string;
}

export interface SyncApi {
	getCurrentUser(apiKey: string): Promise<CurrentUser>;
	registerDevice(apiKey: string, request: RegisterDeviceRequest): Promise<RegisteredDevice>;
	pull(apiKey: string, request: SyncPullRequest): Promise<SyncPullResponse>;
	push(apiKey: string, request: SyncPushRequest): Promise<SyncPushResponse>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function protocolError(): SyncHttpError {
	return new SyncHttpError({
		code: 'SYNC_SERVER',
		message: 'The sync server returned an unexpected response.',
	});
}

function requireUuid(value: unknown): string {
	if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
		throw protocolError();
	}
	return value;
}

function requirePlainRecord(value: unknown): Record<string, unknown> {
	if (!isPlainRecord(value)) {
		throw protocolError();
	}
	return value;
}

function requireNonNegativeSafeInteger(value: unknown): number {
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
		throw protocolError();
	}
	return value;
}

function requireBoolean(value: unknown): boolean {
	if (typeof value !== 'boolean') {
		throw protocolError();
	}
	return value;
}

function parseOptionalUuid(value: unknown): string | undefined {
	if (value === undefined || value === null) {
		return undefined;
	}
	return requireUuid(value);
}

function parseOptionalString(value: unknown): string | undefined {
	if (value === undefined || value === null) {
		return undefined;
	}
	if (typeof value !== 'string') {
		throw protocolError();
	}
	return value;
}

function parseChangeOp(value: unknown): SyncChangeOp {
	if (value !== 'UPSERT' && value !== 'DELETE') {
		throw protocolError();
	}
	return value;
}

function parseSyncChange(value: unknown): SyncChange {
	const record = requirePlainRecord(value);
	const sessionUuid = parseOptionalUuid(record.sessionUuid);
	const op = parseChangeOp(record.op);
	const happenedAt = parseOptionalString(record.happenedAt);
	const projectName = parseOptionalString(record.projectName);
	const language = parseOptionalString(record.language);
	const startTime = parseOptionalString(record.startTime);
	const endTime = parseOptionalString(record.endTime);
	const clientModifiedAt = parseOptionalString(record.clientModifiedAt);
	const ideName = parseOptionalString(record.ideName);
	const ideVersion = parseOptionalString(record.ideVersion);
	const deleted = record.deleted === undefined ? false : requireBoolean(record.deleted);
	return {
		changeId: requireNonNegativeSafeInteger(record.changeId),
		sessionId: requireUuid(record.sessionId),
		...(sessionUuid === undefined ? {} : { sessionUuid }),
		op,
		serverVersion: requireNonNegativeSafeInteger(record.serverVersion),
		...(happenedAt === undefined ? {} : { happenedAt }),
		...(projectName === undefined ? {} : { projectName }),
		...(language === undefined ? {} : { language }),
		...(startTime === undefined ? {} : { startTime }),
		...(endTime === undefined ? {} : { endTime }),
		...(clientModifiedAt === undefined ? {} : { clientModifiedAt }),
		clientVersion: requireNonNegativeSafeInteger(record.clientVersion),
		...(ideName === undefined ? {} : { ideName }),
		...(ideVersion === undefined ? {} : { ideVersion }),
		deleted,
	};
}

/** Validates the `/users/me` data object; account email and display name are deliberately ignored. */
export function parseCurrentUser(data: unknown): CurrentUser {
	if (!isPlainRecord(data)) {
		throw protocolError();
	}
	return { id: requireUuid(data.id) };
}

/** Validates the registered-device response id without retaining other server metadata. */
export function parseRegisteredDevice(data: unknown): RegisteredDevice {
	if (!isPlainRecord(data)) {
		throw protocolError();
	}
	return { id: requireUuid(data.id) };
}

/** Strictly validates a pull page; unknown fields are ignored and optional fields are bounded. */
export function parsePullResponse(data: unknown): SyncPullResponse {
	const record = requirePlainRecord(data);
	if (!Array.isArray(record.changes)) {
		throw protocolError();
	}
	return {
		changes: record.changes.map(parseSyncChange),
		nextCursor: requireNonNegativeSafeInteger(record.nextCursor),
		hasMore: requireBoolean(record.hasMore),
	};
}

/** Strictly validates the push acknowledgement; `nextCursor` is never used as a pull cursor. */
export function parsePushResponse(data: unknown): SyncPushResponse {
	const record = requirePlainRecord(data);
	return { nextCursor: requireNonNegativeSafeInteger(record.nextCursor) };
}

/**
 * Validates the public config data object. `captchaSiteKey` may be missing (Jackson `non_null`
 * omits it when hCaptcha is unset) and is normalized to an empty string; extra fields are ignored.
 */
export function parsePublicConfig(data: unknown): PublicConfig | null {
	if (!isPlainRecord(data)) {
		return null;
	}
	if (typeof data.termsVersion !== 'string') {
		return null;
	}
	if (data.captchaSiteKey !== undefined && typeof data.captchaSiteKey !== 'string') {
		return null;
	}
	return { termsVersion: data.termsVersion, captchaSiteKey: data.captchaSiteKey ?? '' };
}

/**
 * Probes a ctt-server's public config endpoint without any API key. Never throws: transport,
 * proxy and payload mismatches are reported as a discriminated result for the settings panel.
 */
export async function probePublicConfig(
	server: CanonicalServerUrl,
	options: ProbePublicConfigOptions = {},
): Promise<ProbePublicConfigResult> {
	let data: unknown;
	try {
		const client = createSyncHttpClient({ ...options, server, expectedOrigin: server.origin });
		data = await client.getPublic(PUBLIC_CONFIG_PATH);
	} catch (error: unknown) {
		if (error instanceof SyncHttpError) {
			if (error.code === 'SYNC_PROXY_UNSUPPORTED') {
				return { ok: false, reason: 'proxy' };
			}
			if (error.code === 'SYNC_NETWORK') {
				return { ok: false, reason: 'network' };
			}
			return { ok: false, reason: 'not-ctt-server' };
		}
		return { ok: false, reason: 'network' };
	}
	return parsePublicConfig(data) === null ? { ok: false, reason: 'not-ctt-server' } : { ok: true };
}

export function createSyncApi(options: SyncHttpClientOptions): SyncApi {
	const client = createSyncHttpClient(options);
	return {
		async getCurrentUser(apiKey: string): Promise<CurrentUser> {
			return parseCurrentUser(await client.get(apiKey, SYNC_ENDPOINTS.currentUser));
		},
		async registerDevice(apiKey: string, request: RegisterDeviceRequest): Promise<RegisteredDevice> {
			return parseRegisteredDevice(await client.post(apiKey, SYNC_ENDPOINTS.registerDevice, request));
		},
		async pull(apiKey: string, request: SyncPullRequest): Promise<SyncPullResponse> {
			return parsePullResponse(await client.post(apiKey, SYNC_ENDPOINTS.pull, request));
		},
		async push(apiKey: string, request: SyncPushRequest): Promise<SyncPushResponse> {
			return parsePushResponse(await client.post(apiKey, SYNC_ENDPOINTS.push, request));
		},
	};
}
