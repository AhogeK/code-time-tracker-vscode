import { APP_ERROR_CODES, type AppErrorCode } from './errors';
import { parseLocalDateTimeParts } from './local-date-time';
import type { LogLevel, LogRecord } from './logger';
import { redactSecrets } from './redact';
import { publicMessageForCode } from '../ui/public-errors';

export interface DiagnosticsSyncError {
	readonly code: AppErrorCode;
	readonly traceId?: string;
}

export interface DiagnosticsSyncState {
	readonly enabled: boolean;
	readonly bound: boolean;
	readonly serverConfigured: boolean;
	readonly lastSyncAt?: string;
	readonly lastError?: DiagnosticsSyncError;
	readonly cursorResetPending: boolean;
	readonly pendingBinding: 'none' | 'valid' | 'invalid';
	readonly pendingReplay: boolean;
	readonly deviceState: 'not-registered' | 'registered' | 'revoked';
}

export interface DiagnosticsStorageState {
	readonly status: 'initializing' | 'ready' | 'disabled' | 'failed';
	readonly code?: AppErrorCode;
}

export interface DiagnosticsInput {
	readonly extensionVersion: string;
	readonly vscodeVersion: string;
	readonly osDescription: string;
	readonly storage: DiagnosticsStorageState;
	readonly sync: DiagnosticsSyncState;
	readonly logRecords: readonly LogRecord[];
	readonly now?: () => Date;
}

export const MAX_DIAGNOSTIC_LOG_LINES = 100;
export const MAX_DIAGNOSTICS_CHARS = 16_000;

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;
const KNOWN_CODES: ReadonlySet<string> = new Set(APP_ERROR_CODES);
const KNOWN_LEVELS: ReadonlySet<string> = new Set<LogLevel>(['trace', 'debug', 'info', 'warn', 'error']);
const STORAGE_STATUSES: ReadonlySet<string> = new Set(['initializing', 'ready', 'disabled', 'failed']);
const DEVICE_STATES: ReadonlySet<string> = new Set(['not-registered', 'registered', 'revoked']);
const PENDING_BINDINGS: ReadonlySet<string> = new Set(['none', 'valid', 'invalid']);
const CANONICAL_SECONDS_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
const SAFE_TRACE_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})?$/;

function sanitizeTrimmed(value: unknown, maxChars: number): string {
	const text = typeof value === 'string' ? value.replace(CONTROL_CHARS, '') : '';
	return text.trim().slice(0, maxChars).trim();
}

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

function sanitizeLogTimestamp(value: unknown): string | undefined {
	if (typeof value !== 'string') {
		return undefined;
	}
	const cleaned = value.replace(CONTROL_CHARS, '').trim();
	return ISO_TIMESTAMP_PATTERN.test(cleaned) ? cleaned : undefined;
}

function renderLogRecord(record: LogRecord): string {
	const level = KNOWN_LEVELS.has(record.level) ? record.level : 'info';
	const at = sanitizeLogTimestamp(record.at);
	const rawMessage = (typeof record.message === 'string' ? record.message : '').replace(CONTROL_CHARS, '');
	const message = redactSecrets(rawMessage).slice(0, 500);
	return `[${level}]${at === undefined ? '' : ` ${at}`} ${message}`;
}

function renderLastError(error: DiagnosticsSyncError | undefined): string {
	if (error === undefined) {
		return 'none';
	}
	const code = sanitizeCode(error.code);
	const traceId = sanitizeTraceId(error.traceId);
	const correlation = traceId === undefined ? '' : ` traceId=${traceId}`;
	return `${code}${correlation} - ${publicMessageForCode(code)}`;
}

/**
 * Builds the copyable local diagnostics report from an allowlist of non-secret fields.
 * Every field is validated against fixed shapes, the error message is derived from the
 * public table rather than persisted text, and the final report passes redaction before
 * the length cap is enforced.
 */
export function buildDiagnosticsReport(input: DiagnosticsInput): string {
	const generatedAt = (input.now ?? (() => new Date()))().toISOString();
	const extensionVersion = sanitizeTrimmed(input.extensionVersion, 64);
	const vscodeVersion = sanitizeTrimmed(input.vscodeVersion, 64);
	const osDescription = sanitizeTrimmed(input.osDescription, 80);
	const storageStatus = STORAGE_STATUSES.has(input.storage.status) ? input.storage.status : 'failed';
	const storageCode =
		input.storage.code === undefined ? undefined : sanitizeCode(input.storage.code);
	const storageLine =
		storageCode === undefined ? `Storage: ${storageStatus}` : `Storage: ${storageStatus} (${storageCode})`;
	const lastSyncAt = sanitizeLocalSeconds(input.sync.lastSyncAt) ?? 'never';
	const deviceState = DEVICE_STATES.has(input.sync.deviceState) ? input.sync.deviceState : 'not-registered';
	const pendingBinding = PENDING_BINDINGS.has(input.sync.pendingBinding) ? input.sync.pendingBinding : 'none';

	const headLines = [
		'Code Time Tracker Diagnostics',
		`Generated: ${generatedAt}`,
		`Extension: ${extensionVersion}`,
		`VS Code: ${vscodeVersion}`,
		`OS: ${osDescription}`,
		storageLine,
		'',
		'Sync',
		`Enabled: ${input.sync.enabled ? 'yes' : 'no'}`,
		`Bound: ${input.sync.bound ? 'yes' : 'no'}`,
		`Server URL configured: ${input.sync.serverConfigured ? 'yes' : 'no'}`,
		`Device: ${deviceState}`,
		`Last sync: ${lastSyncAt}`,
		`Last error: ${renderLastError(input.sync.lastError)}`,
		`Cursor reset pending: ${input.sync.cursorResetPending ? 'yes' : 'no'}`,
		`Pending binding journal: ${pendingBinding}`,
		`Pending replay: ${input.sync.pendingReplay ? 'yes' : 'no'}`,
		'',
	];

	const total = input.logRecords.length;
	const tail = input.logRecords.slice(-MAX_DIAGNOSTIC_LOG_LINES).map(renderLogRecord);
	const render = (kept: number): string => {
		const lines = [
			...headLines,
			`Recent logs (${kept} of ${total}):`,
			...tail.slice(tail.length - kept),
		];
		if (kept < total) {
			lines.push('... (logs truncated)');
		}
		return lines.join('\n');
	};

	let kept = tail.length;
	let report = redactSecrets(render(kept));
	while (report.length > MAX_DIAGNOSTICS_CHARS && kept > 0) {
		kept -= 1;
		report = redactSecrets(render(kept));
	}
	return report;
}
