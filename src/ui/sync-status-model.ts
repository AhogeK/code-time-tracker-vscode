import { APP_ERROR_CODES, type AppErrorCode } from '../common/errors';
import { parseLocalDateTimeParts } from '../common/local-date-time';
import { publicMessageForCode } from './public-errors';
import { isTerminalSyncError } from '../sync/error-classification';

export type SyncStateKind = 'disabled' | 'unbound' | 'ok' | 'retrying' | 'failed';
export type SyncDeviceState = 'not-registered' | 'registered' | 'revoked';

export interface SyncStatusInput {
	readonly syncEnabled: boolean;
	readonly bound: boolean;
	readonly lastSyncAt?: string;
	readonly lastError?: { readonly code: AppErrorCode; readonly traceId?: string };
}

export interface SyncStatusSummary {
	readonly kind: SyncStateKind;
	readonly tooltipLine: string;
	readonly statusLine: string;
	readonly deviceState: SyncDeviceState;
	readonly lastSyncAt?: string;
	readonly error?: { readonly code: AppErrorCode; readonly message: string; readonly traceId?: string };
}

const KNOWN_CODES: ReadonlySet<string> = new Set(APP_ERROR_CODES);
const CANONICAL_SECONDS_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
const SAFE_TRACE_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

function sanitizeCode(code: unknown): AppErrorCode {
	return typeof code === 'string' && KNOWN_CODES.has(code) ? (code as AppErrorCode) : 'UNKNOWN';
}

function sanitizeTraceId(traceId: unknown): string | undefined {
	return typeof traceId === 'string' && SAFE_TRACE_ID_PATTERN.test(traceId) ? traceId : undefined;
}

function sanitizeLocalSeconds(value: unknown): string | undefined {
	if (typeof value !== 'string' || !CANONICAL_SECONDS_PATTERN.test(value)) {
		return undefined;
	}
	return parseLocalDateTimeParts(value) === null ? undefined : value;
}

function lastSyncSuffix(lastSyncAt: string | undefined): string {
	return lastSyncAt === undefined ? '' : ` Last sync: ${lastSyncAt}.`;
}

/** Builds the fixed user-facing sync status summary from settings and persisted sync state. */
export function describeSyncStatus(input: SyncStatusInput): SyncStatusSummary {
	const lastSyncAt = sanitizeLocalSeconds(input.lastSyncAt);
	const lastError = input.lastError;
	const code = lastError === undefined ? undefined : sanitizeCode(lastError.code);
	const traceId = lastError === undefined ? undefined : sanitizeTraceId(lastError.traceId);
	const error =
		code === undefined
			? undefined
			: {
					code,
					message: publicMessageForCode(code),
					...(traceId === undefined ? {} : { traceId }),
				};
	const kind: SyncStateKind = !input.syncEnabled
		? 'disabled'
		: !input.bound
			? 'unbound'
			: code === undefined
				? 'ok'
				: isTerminalSyncError({ code })
					? 'failed'
					: 'retrying';
	const deviceState: SyncDeviceState = !input.bound
		? 'not-registered'
		: code === 'SYNC_DEVICE_REVOKED'
			? 'revoked'
			: 'registered';

	let tooltipLine: string;
	let statusLine: string;
	if (kind === 'disabled') {
		tooltipLine = 'Sync: disabled';
		statusLine = 'Sync status: disabled.';
	} else if (kind === 'unbound') {
		tooltipLine = 'Sync: not configured';
		statusLine = 'Sync status: not configured. Set the server URL and bind an API key.';
	} else if (kind === 'ok') {
		tooltipLine = `Sync: up to date${lastSyncAt === undefined ? '' : ` · Last sync: ${lastSyncAt}`}`;
		statusLine = `Sync status: up to date.${lastSyncSuffix(lastSyncAt)}`;
	} else if (kind === 'retrying') {
		const message = error?.message ?? publicMessageForCode('UNKNOWN');
		tooltipLine = `Sync: retrying after an error${lastSyncAt === undefined ? '' : ` · Last sync: ${lastSyncAt}`}`;
		statusLine = `Sync status: retrying. ${message}${lastSyncSuffix(lastSyncAt)}`;
	} else {
		const message = error?.message ?? publicMessageForCode('UNKNOWN');
		tooltipLine = `Sync: action required${lastSyncAt === undefined ? '' : ` · Last sync: ${lastSyncAt}`}`;
		statusLine = `Sync status: action required. ${message}${lastSyncSuffix(lastSyncAt)}`;
	}

	return {
		kind,
		tooltipLine,
		statusLine,
		deviceState,
		...(lastSyncAt === undefined ? {} : { lastSyncAt }),
		...(error === undefined ? {} : { error }),
	};
}
