import { AppError } from '../common/errors';
import { mapPlatform } from '../common/platform';
import type { RegisterDeviceRequest } from './api';
import { isDeviceUnknownError, SyncHttpError } from './http';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DeviceMetadata extends RegisterDeviceRequest {}

export interface DeviceMetadataInput {
	readonly deviceId: string;
	readonly hostname: string;
	readonly platform: NodeJS.Platform;
	readonly ideVersion: string;
	readonly appVersion: string;
}

function bounded(value: string | undefined, maxLength: number, fallback: string): string {
	const trimmed = typeof value === 'string' ? value.trim() : '';
	const selected = trimmed.length > 0 ? trimmed : fallback;
	return selected.slice(0, maxLength);
}

/**
 * Builds the bounded installation-level device metadata. The hostname/version inputs are
 * injected so tests never read the operator's real machine identity.
 */
export function buildDeviceMetadata(input: DeviceMetadataInput): DeviceMetadata {
	if (typeof input.deviceId !== 'string' || !UUID_PATTERN.test(input.deviceId)) {
		throw new AppError({ code: 'CONFIG_INVALID', message: 'The installation device id is invalid.' });
	}
	return {
		deviceId: input.deviceId,
		deviceName: bounded(input.hostname, 255, 'Unknown device'),
		platform: bounded(mapPlatform(input.platform), 50, 'Unknown'),
		ideName: 'VSCode',
		ideVersion: bounded(input.ideVersion, 50, 'Unknown'),
		appVersion: bounded(input.appVersion, 50, 'Unknown'),
	};
}

/**
 * Re-registers the same device and retries a sync operation exactly once when the server
 * reports 404 COMMON_002. Non-device 404s and all other errors propagate unchanged.
 */
export async function withDeviceRecovery<T>(
	operation: () => Promise<T>,
	reRegister: () => Promise<void>,
): Promise<T> {
	try {
		return await operation();
	} catch (error: unknown) {
		if (!isDeviceUnknownError(error)) {
			throw error;
		}
		await reRegister();
		try {
			return await operation();
		} catch (retryError: unknown) {
			if (isDeviceUnknownError(retryError)) {
				throw new SyncHttpError({
					code: 'SYNC_DEVICE_REVOKED',
					message: 'This device is no longer registered for sync.',
					hint: 'Bind the API key again to register this device for sync, or retry the sync.',
					httpStatus: retryError.httpStatus,
					serverCode: retryError.serverCode,
					traceId: retryError.traceId,
				});
			}
			throw retryError;
		}
	}
}
