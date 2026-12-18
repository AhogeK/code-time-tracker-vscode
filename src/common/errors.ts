export const APP_ERROR_CODES = [
	'DATABASE_NOT_FOUND',
	'DATABASE_SCHEMA_UNSUPPORTED',
	'DATABASE_LOCKED',
	'DATABASE_ERROR',
	'SESSION_CONFLICT',
	'CONFIG_INVALID',
	'IMPORT_INVALID',
	'EXPORT_FAILED',
	'SYNC_NOT_CONFIGURED',
	'SYNC_INVALID_KEY',
	'SYNC_AUTH_FAILED',
	'SYNC_DEVICE_REVOKED',
	'SYNC_DEVICE_CONFLICT',
	'SYNC_NOT_BOUND',
	'SYNC_PROXY_UNSUPPORTED',
	'SYNC_RECOVERY_REQUIRED',
	'SYNC_RATE_LIMITED',
	'SYNC_NETWORK',
	'SYNC_SERVER',
	'SYNC_REQUEST_REJECTED',
	'UNKNOWN',
] as const;

export type AppErrorCode = (typeof APP_ERROR_CODES)[number];

export interface AppErrorOptions {
	readonly code: AppErrorCode;
	readonly message: string;
	readonly hint?: string;
	readonly cause?: unknown;
	readonly traceId?: string;
	readonly retryAfterMs?: number;
}

/**
 * Structured extension error with a stable code, an actionable user hint and optional
 * server correlation data (`traceId`) that is safe to log and show.
 */
export class AppError extends Error {
	readonly code: AppErrorCode;
	readonly hint?: string;
	readonly traceId?: string;
	readonly retryAfterMs?: number;

	constructor(options: AppErrorOptions) {
		super(options.message, { cause: options.cause });
		this.name = 'AppError';
		this.code = options.code;
		this.hint = options.hint;
		this.traceId = options.traceId;
		this.retryAfterMs = options.retryAfterMs;
	}
}

export function isAppError(value: unknown): value is AppError {
	return value instanceof AppError;
}

/** Normalizes any thrown value into an `AppError` without losing the original cause. */
export function toAppError(error: unknown): AppError {
	if (isAppError(error)) {
		return error;
	}
	if (error instanceof Error) {
		return new AppError({ code: 'UNKNOWN', message: error.message, cause: error });
	}
	return new AppError({ code: 'UNKNOWN', message: String(error), cause: error });
}

/** Produces the text shown to the user: the problem followed by the actionable hint. */
export function formatUserError(error: AppError): string {
	return error.hint ? `${error.message} ${error.hint}` : error.message;
}
