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
	SYNC_NOT_CONFIGURED: 'Cloud sync is not configured. Set the server URL and bind an API key.',
	SYNC_INVALID_KEY: 'The API key format is invalid. Paste the key copied from ctt-server.',
	SYNC_AUTH_FAILED: 'The sync API key is invalid, expired, revoked, or missing the required scope. Create a new key and bind it.',
	SYNC_DEVICE_REVOKED: 'This device is no longer registered for sync. Bind the API key again to re-register it.',
	SYNC_DEVICE_CONFLICT: 'This device is already registered to another ctt-server account and cannot be moved.',
	SYNC_NOT_BOUND: 'The sync API key is not bound to this server URL. Bind the API key again.',
	SYNC_PROXY_UNSUPPORTED: 'Cloud sync cannot be used while a proxy is configured. Clear the proxy settings and try again.',
	SYNC_RECOVERY_REQUIRED: 'The sync binding state needs recovery. Run "Unbind API Key" to reset it, then bind again.',
	SYNC_RATE_LIMITED: 'The sync server is rate limiting requests. Wait and try again.',
	SYNC_NETWORK: 'Could not reach the sync server. Check the server URL and network connection.',
	SYNC_SERVER: 'The sync server returned an error. Try again later.',
	SYNC_REQUEST_REJECTED: 'The sync server rejected the sync request. Update the extension if this persists.',
	UNKNOWN: 'Code Time Tracker could not complete the request.',
};

const KNOWN_CODES: ReadonlySet<string> = new Set(APP_ERROR_CODES);

/** Returns the fixed public message for a known error code, or the generic message otherwise. */
export function publicMessageForCode(code: AppErrorCode): string {
	return KNOWN_CODES.has(code) ? PUBLIC_MESSAGES[code] : PUBLIC_MESSAGES.UNKNOWN;
}

/**
 * Projects any thrown value to an allowlisted public failure. Raw error messages, hints, stack
 * traces, paths, URLs and tokens are never forwarded; diagnostics stay in the redacted log channel.
 */
export function projectPublicFailure(error: unknown): PublicFailure {
	const code: AppErrorCode =
		error instanceof AppError && KNOWN_CODES.has(error.code) ? error.code : 'UNKNOWN';
	return { code, message: PUBLIC_MESSAGES[code] };
}
