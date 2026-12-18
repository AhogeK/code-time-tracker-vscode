import { Worker } from 'node:worker_threads';
import { DataTransferError } from './errors';
import {
	MAX_TRANSFER_FILE_BYTES,
	MAX_TRANSFER_SESSIONS,
	parseExportData,
	type ExportData,
} from './format';
import type { CodingSessionRecord } from '../storage/models';
import {
	WORKER_INVALID_RESPONSE_MESSAGE,
	WORKER_TIMEOUT_MESSAGE,
	WORKER_UNEXPECTED_MESSAGE,
	type TransferWorkerFailureCode,
	type TransferWorkerResult,
	type TransferWorkerTask,
} from './worker-protocol';

export const TRANSFER_WORKER_TIMEOUT_MS = 30_000;

export interface TransferLimits {
	readonly maxBytes: number;
	readonly maxSessions: number;
}

export const DEFAULT_TRANSFER_LIMITS: TransferLimits = Object.freeze({
	maxBytes: MAX_TRANSFER_FILE_BYTES,
	maxSessions: MAX_TRANSFER_SESSIONS,
});

export interface TransferRunner {
	buildExportJson(
		records: readonly CodingSessionRecord[],
		nowMs: number,
		limits: TransferLimits,
	): Promise<string>;
	readImportFile(path: string, limits: TransferLimits): Promise<ExportData>;
}

export interface WorkerTransferOptions {
	readonly timeoutMs?: number;
	readonly resourceLimits?: {
		readonly maxOldGenerationSizeMb?: number;
		readonly maxYoungGenerationSizeMb?: number;
	};
}

interface DefaultWorkerTransferOptions {
	readonly timeoutMs: number;
	readonly resourceLimits: {
		readonly maxOldGenerationSizeMb: number;
		readonly maxYoungGenerationSizeMb: number;
	};
}

const DEFAULT_WORKER_OPTIONS: DefaultWorkerTransferOptions = {
	timeoutMs: TRANSFER_WORKER_TIMEOUT_MS,
	resourceLimits: {
		maxOldGenerationSizeMb: 256,
		maxYoungGenerationSizeMb: 64,
	},
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function workerOptions(options: WorkerTransferOptions | undefined): DefaultWorkerTransferOptions {
	const timeout = options?.timeoutMs;
	const timeoutMs =
		typeof timeout === 'number' && Number.isFinite(timeout) && timeout > 0
			? timeout
			: DEFAULT_WORKER_OPTIONS.timeoutMs;
	return {
		timeoutMs,
		resourceLimits: {
			...DEFAULT_WORKER_OPTIONS.resourceLimits,
			...(options?.resourceLimits ?? {}),
		},
	};
}

/**
 * Runs one bounded worker request. Raw worker errors, exits and malformed responses map to
 * fixed path-free DataTransferError values; the worker is always terminated and the timer
 * cleared in `finally`.
 */
export async function runTransferWorkerTask(
	workerScript: string,
	task: TransferWorkerTask | unknown,
	options?: WorkerTransferOptions,
): Promise<unknown> {
	const resolved = workerOptions(options);
	let worker: Worker;
	try {
		worker = new Worker(workerScript, { resourceLimits: resolved.resourceLimits });
	} catch {
		throw new DataTransferError('UNKNOWN', WORKER_UNEXPECTED_MESSAGE);
	}
	let timer: NodeJS.Timeout | undefined;
	try {
		return await new Promise<unknown>((resolve, reject) => {
			let settled = false;
			const fail = (message: string): void => {
				if (settled) {
					return;
				}
				settled = true;
				reject(new DataTransferError('UNKNOWN', message));
			};
			worker.once('message', (value: unknown) => {
				if (settled) {
					return;
				}
				settled = true;
				resolve(value);
			});
			worker.once('error', () => fail(WORKER_UNEXPECTED_MESSAGE));
			worker.once('exit', () => fail(WORKER_UNEXPECTED_MESSAGE));
			timer = setTimeout(() => fail(WORKER_TIMEOUT_MESSAGE), resolved.timeoutMs);
			timer.unref();
			try {
				worker.postMessage(task);
			} catch {
				fail(WORKER_UNEXPECTED_MESSAGE);
			}
		});
	} finally {
		if (timer) {
			clearTimeout(timer);
		}
		try {
			await worker.terminate();
		} catch {
			// Worker already exited.
		}
	}
}

function isTransferFailureCode(value: unknown): value is TransferWorkerFailureCode {
	return value === 'IMPORT_INVALID' || value === 'EXPORT_FAILED';
}

const FIXED_WORKER_MESSAGES: ReadonlySet<string> = new Set([
	'The selected file is not valid JSON.',
	'The selected file is not a Code Time Tracker export.',
	'Unsupported export version.',
	'The export time is invalid.',
	'The session count in the export file is invalid.',
	'The sessions list in the export file is invalid.',
	'The export failed because the shared database contains session data that cannot be exported safely.',
	'The session count does not match the sessions list.',
	'The import request is invalid.',
	'The selected file could not be read.',
	'The selected file is not a regular file.',
	'The selected file is too large to import.',
	'The selected file is not valid UTF-8.',
	'The selected file is not valid Code Time Tracker export data.',
	'The export request is invalid.',
	'The export contains too many sessions to create an importable file.',
	'The exported data is too large to create an importable file.',
	'The export data could not be prepared.',
	'The data transfer request is invalid.',
	'The data transfer could not be completed.',
]);

const ROW_REASONS: ReadonlySet<string> = new Set([
	'the session must be an object.',
	'the session contains an unexpected field.',
	'sessionUuid is invalid.',
	'userId is invalid.',
	'projectName is invalid.',
	'language is invalid.',
	'platform is invalid.',
	'ideName is invalid.',
	'ideVersion is invalid.',
	'startTime is invalid.',
	'endTime is invalid.',
	'lastModified is invalid.',
	'endTime must be after startTime.',
]);

function isSafeWorkerMessage(value: unknown): value is string {
	if (
		typeof value !== 'string' ||
		value.length === 0 ||
		value.length > 300 ||
		/[\u0000-\u001f\u007f]/.test(value)
	) {
		return false;
	}
	if (FIXED_WORKER_MESSAGES.has(value)) {
		return true;
	}
	if (/^The export contains too many sessions \(maximum \d{1,6}\)\.$/.test(value)) {
		return true;
	}
	const row = /^Invalid session at row \d{1,6}: (.+)$/.exec(value);
	return row !== null && ROW_REASONS.has(row[1]);
}

function isExportDataShape(value: unknown): value is ExportData {
	if (!isPlainRecord(value)) {
		return false;
	}
	return (
		value.exportVersion === '1.0' &&
		typeof value.exportTime === 'string' &&
		typeof value.totalSessions === 'number' &&
		Array.isArray(value.sessions)
	);
}

function parseWorkerResult(raw: unknown, kind: 'import' | 'export'): TransferWorkerResult {
	if (!isPlainRecord(raw) || typeof raw.ok !== 'boolean') {
		throw new DataTransferError('UNKNOWN', WORKER_INVALID_RESPONSE_MESSAGE);
	}
	if (!raw.ok) {
		if (!isTransferFailureCode(raw.code) || !isSafeWorkerMessage(raw.message)) {
			throw new DataTransferError('UNKNOWN', WORKER_INVALID_RESPONSE_MESSAGE);
		}
		return { ok: false, code: raw.code, message: raw.message };
	}
	if (!('value' in raw)) {
		throw new DataTransferError('UNKNOWN', WORKER_INVALID_RESPONSE_MESSAGE);
	}
	if (kind === 'export') {
		if (typeof raw.value !== 'string') {
			throw new DataTransferError('UNKNOWN', WORKER_INVALID_RESPONSE_MESSAGE);
		}
		return { ok: true, value: raw.value };
	}
	if (!isExportDataShape(raw.value)) {
		throw new DataTransferError('UNKNOWN', WORKER_INVALID_RESPONSE_MESSAGE);
	}
	return { ok: true, value: raw.value };
}

export function createWorkerTransferRunner(
	workerScript: string,
	options?: WorkerTransferOptions,
): TransferRunner {
	return {
		async buildExportJson(records, nowMs, limits) {
			const raw = await runTransferWorkerTask(
				workerScript,
				{
					type: 'build-export-json',
					records,
					nowMs,
					maxBytes: limits.maxBytes,
					maxSessions: limits.maxSessions,
				},
				options,
			);
			const result = parseWorkerResult(raw, 'export');
			if (!result.ok) {
				throw new DataTransferError(result.code, result.message);
			}
			if (typeof result.value !== 'string') {
				throw new DataTransferError('UNKNOWN', WORKER_INVALID_RESPONSE_MESSAGE);
			}
			return result.value;
		},
		async readImportFile(path, limits) {
			const raw = await runTransferWorkerTask(
				workerScript,
				{
					type: 'read-import-file',
					path,
					maxBytes: limits.maxBytes,
					maxSessions: limits.maxSessions,
				},
				options,
			);
			const result = parseWorkerResult(raw, 'import');
			if (!result.ok) {
				throw new DataTransferError(result.code, result.message);
			}
			if (!isExportDataShape(result.value)) {
				throw new DataTransferError('UNKNOWN', WORKER_INVALID_RESPONSE_MESSAGE);
			}
			try {
				return parseExportData(result.value, { maxSessions: limits.maxSessions });
			} catch {
				throw new DataTransferError('UNKNOWN', WORKER_INVALID_RESPONSE_MESSAGE);
			}
		},
	};
}
