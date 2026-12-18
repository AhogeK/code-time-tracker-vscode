import {
	createSyncHttpClient,
	SyncHttpError,
	type SyncHttpClientOptions,
} from './http';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SYNC_ENDPOINTS = {
	currentUser: '/api/v1/users/me',
	registerDevice: '/api/v1/devices',
} as const;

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

export function createSyncApi(options: SyncHttpClientOptions): SyncApi {
	const client = createSyncHttpClient(options);
	return {
		async getCurrentUser(apiKey: string): Promise<CurrentUser> {
			return parseCurrentUser(await client.get(apiKey, SYNC_ENDPOINTS.currentUser));
		},
		async registerDevice(apiKey: string, request: RegisterDeviceRequest): Promise<RegisteredDevice> {
			return parseRegisteredDevice(await client.post(apiKey, SYNC_ENDPOINTS.registerDevice, request));
		},
	};
}
