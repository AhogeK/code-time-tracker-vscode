import type { AppErrorCode } from '../common/errors';

/** Sync failures that require user action and stop automatic retries. */
const TERMINAL_SYNC_ERROR_CODES: ReadonlySet<AppErrorCode> = new Set<AppErrorCode>([
	'SYNC_REQUEST_REJECTED',
	'SYNC_AUTH_FAILED',
	'SYNC_DEVICE_CONFLICT',
	'SYNC_DEVICE_REVOKED',
	'SYNC_NOT_BOUND',
	'SYNC_INVALID_KEY',
	'SYNC_PROXY_UNSUPPORTED',
	'SYNC_RECOVERY_REQUIRED',
	'SYNC_NOT_CONFIGURED',
]);

export function isTerminalSyncError(error: { readonly code: AppErrorCode }): boolean {
	return TERMINAL_SYNC_ERROR_CODES.has(error.code);
}
