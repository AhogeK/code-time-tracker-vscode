import { APP_ERROR_CODES, AppError, type AppErrorCode } from '../common/errors';

/** Fixed, path-free, bounded failure text safe to display in UI surfaces and dialogs. */
export interface PublicFailure {
	readonly code: AppErrorCode;
	readonly message: string;
}

const PUBLIC_MESSAGES: Readonly<Record<AppErrorCode, string>> = {
	DATABASE_NOT_FOUND:
		'The shared Code Time Tracker database was not found. Open the JetBrains plugin once to create it.',
	DATABASE_SCHEMA_UNSUPPORTED: 'The shared database schema is not supported by this version.',
	DATABASE_LOCKED: 'The shared database is busy. Try again in a moment.',
	DATABASE_ERROR: 'The shared database could not be read.',
	SESSION_CONFLICT: 'The request could not be completed.',
	CONFIG_INVALID: 'The request could not be completed.',
	IMPORT_INVALID: 'The request could not be completed.',
	EXPORT_FAILED: 'The request could not be completed.',
	SYNC_NOT_CONFIGURED: 'Sync is not available.',
	SYNC_AUTH_FAILED: 'Sync is not available.',
	SYNC_DEVICE_REVOKED: 'Sync is not available.',
	SYNC_RATE_LIMITED: 'Sync is not available.',
	SYNC_NETWORK: 'Sync is not available.',
	SYNC_SERVER: 'Sync is not available.',
	UNKNOWN: 'Code Time Tracker could not complete the request.',
};

const KNOWN_CODES: ReadonlySet<string> = new Set(APP_ERROR_CODES);

/**
 * Projects any thrown value to an allowlisted public failure. Raw error messages, hints, stack
 * traces, paths, URLs and tokens are never forwarded; diagnostics stay in the redacted log channel.
 */
export function projectPublicFailure(error: unknown): PublicFailure {
	const code: AppErrorCode =
		error instanceof AppError && KNOWN_CODES.has(error.code) ? error.code : 'UNKNOWN';
	return { code, message: PUBLIC_MESSAGES[code] };
}
