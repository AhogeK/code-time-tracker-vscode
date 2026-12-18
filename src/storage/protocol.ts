import { APP_ERROR_CODES, AppError, type AppErrorCode } from '../common/errors';
import { redactSecrets } from '../common/redact';

export const STORAGE_METHODS = [
	'initialize',
	'dispose',
	'getOrCreateInstallationId',
	'insertSession',
	'saveSessionCheckpoint',
	'findBySessionUuid',
	'findBySessionUuidForOwner',
	'findBySessionUuids',
	'listByTimeRange',
	'listSessionsForExport',
	'computeStatsSnapshot',
	'computeStatsSummary',
	'computeStatsViewSnapshot',
	'listDirty',
	'markSynced',
	'markSyncedIfUnchanged',
	'markDeleted',
	'upsertSyncedSessions',
	'importSessions',
	'switchAccount',
	'getPullCursor',
	'setPullCursor',
	'clearCursor',
	'getLastPushAt',
	'setPushAt',
	'getLastSyncAt',
	'setLastSyncAt',
] as const;

export type StorageMethod = (typeof STORAGE_METHODS)[number];

export interface StorageRequest {
	readonly id: number;
	readonly method: StorageMethod;
	readonly params: unknown;
}

export type StorageResponse =
	| { readonly id: number; readonly ok: true; readonly result: unknown }
	| { readonly id: number; readonly ok: false; readonly error: SerializedAppError };

export interface SerializedAppError {
	readonly code: AppErrorCode;
	readonly message: string;
	readonly hint?: string;
	readonly traceId?: string;
	readonly retryAfterMs?: number;
}

const FORBIDDEN_KEYS: readonly string[] = ['__proto__', 'constructor', 'prototype'];
const TRACE_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const MAX_ERROR_TEXT = 500;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function isStorageMethod(value: string): value is StorageMethod {
	return (STORAGE_METHODS as readonly string[]).includes(value);
}

/** Validates the request envelope; returns null for anything malformed or unknown. */
export function parseStorageRequest(value: unknown): StorageRequest | null {
	if (!isPlainRecord(value)) {
		return null;
	}
	for (const key of Object.keys(value)) {
		if (FORBIDDEN_KEYS.includes(key) || !['id', 'method', 'params'].includes(key)) {
			return null;
		}
	}
	if (!('id' in value) || !('method' in value) || !('params' in value)) {
		return null;
	}
	if (typeof value.id !== 'number' || !Number.isInteger(value.id) || value.id <= 0) {
		return null;
	}
	if (typeof value.method !== 'string' || !isStorageMethod(value.method)) {
		return null;
	}
	if (!isPlainRecord(value.params)) {
		return null;
	}
	for (const key of Object.keys(value.params)) {
		if (FORBIDDEN_KEYS.includes(key)) {
			return null;
		}
	}
	return { id: value.id, method: value.method, params: value.params };
}

function boundedRedacted(value: string): string {
	return redactSecrets(value).slice(0, MAX_ERROR_TEXT);
}

function isAppErrorCode(value: unknown): value is AppErrorCode {
	return typeof value === 'string' && (APP_ERROR_CODES as readonly string[]).includes(value);
}

function sqliteErrcode(error: unknown): number | undefined {
	if (typeof error !== 'object' || error === null || !('errcode' in error)) {
		return undefined;
	}
	return typeof error.errcode === 'number' ? error.errcode : undefined;
}

/** Maps any thrown value into allowlisted, redacted, bounded fields. */
export function serializeError(error: unknown): SerializedAppError {
	if (error instanceof AppError) {
		const message = boundedRedacted(error.message);
		const result: { code: AppErrorCode; message: string; hint?: string; traceId?: string; retryAfterMs?: number } = {
			code: isAppErrorCode(error.code) ? error.code : 'UNKNOWN',
			message,
		};
		if (error.hint) {
			result.hint = boundedRedacted(error.hint);
		}
		if (error.traceId && TRACE_ID_PATTERN.test(error.traceId)) {
			result.traceId = error.traceId;
		}
		if (typeof error.retryAfterMs === 'number' && Number.isFinite(error.retryAfterMs) && error.retryAfterMs >= 0) {
			result.retryAfterMs = error.retryAfterMs;
		}
		return result;
	}
	const errcode = sqliteErrcode(error);
	if (errcode === 5 || errcode === 6) {
		return {
			code: 'DATABASE_LOCKED',
			message: 'Shared database is busy.',
			hint: 'Close other programs writing to the shared database and try again.',
		};
	}
	if (errcode !== undefined && [8, 10, 11, 13, 14, 26].includes(errcode)) {
		return {
			code: 'DATABASE_ERROR',
			message: 'Shared database is unavailable.',
			hint: 'Check file permissions and that the shared database is not corrupted.',
		};
	}
	return { code: 'UNKNOWN', message: 'Storage operation failed.' };
}

/** Reconstructs an AppError from untrusted fields without ever throwing. */
export function deserializeError(error: unknown): AppError {
	try {
		if (!isPlainRecord(error)) {
			return new AppError({ code: 'UNKNOWN', message: 'Storage operation failed.' });
		}
		const code = 'code' in error && isAppErrorCode(error.code) ? error.code : 'UNKNOWN';
		const message = 'message' in error && typeof error.message === 'string' ? error.message : 'Storage operation failed.';
		const options: { code: AppErrorCode; message: string; hint?: string; traceId?: string; retryAfterMs?: number } = {
			code,
			message,
		};
		if ('hint' in error && typeof error.hint === 'string') {
			options.hint = error.hint;
		}
		if ('traceId' in error && typeof error.traceId === 'string' && TRACE_ID_PATTERN.test(error.traceId)) {
			options.traceId = error.traceId;
		}
		if (
			'retryAfterMs' in error &&
			typeof error.retryAfterMs === 'number' &&
			Number.isFinite(error.retryAfterMs) &&
			error.retryAfterMs >= 0
		) {
			options.retryAfterMs = error.retryAfterMs;
		}
		return new AppError(options);
	} catch {
		return new AppError({ code: 'UNKNOWN', message: 'Storage operation failed.' });
	}
}

export function isStorageResponse(value: unknown): value is StorageResponse {
	if (!isPlainRecord(value)) {
		return false;
	}
	if (!('id' in value) || typeof value.id !== 'number' || !Number.isInteger(value.id)) {
		return false;
	}
	if (!('ok' in value) || typeof value.ok !== 'boolean') {
		return false;
	}
	if (value.ok) {
		return 'result' in value;
	}
	return 'error' in value;
}

/** Reads a response id for matching even when the response body is malformed. */
export function extractResponseId(value: unknown): number | undefined {
	if (!isPlainRecord(value)) {
		return undefined;
	}
	return 'id' in value && typeof value.id === 'number' && Number.isInteger(value.id) ? value.id : undefined;
}
