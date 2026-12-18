import { constants as fsConstants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { TextDecoder } from 'node:util';
import { parentPort } from 'node:worker_threads';
import type { CodingSessionRecord } from '../storage/models';
import { DataTransferError } from './errors';
import {
	createExportData,
	parseExportDataText,
	serializeExportData,
	type ExportData,
} from './format';
import type { BuildExportJsonTask, ReadImportFileTask, TransferWorkerResult } from './worker-protocol';

const MAX_MESSAGE_LENGTH = 300;

function fail(code: 'IMPORT_INVALID' | 'EXPORT_FAILED', message: string): TransferWorkerResult {
	return { ok: false, code, message };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function positiveLimit(value: unknown): number | null {
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
		return null;
	}
	return value;
}

function safeDataTransferError(error: unknown, fallbackCode: 'IMPORT_INVALID' | 'EXPORT_FAILED', fallback: string): TransferWorkerResult {
	if (error instanceof DataTransferError && error.message.length <= MAX_MESSAGE_LENGTH) {
		const code = error.code === 'EXPORT_FAILED' ? 'EXPORT_FAILED' : 'IMPORT_INVALID';
		return fail(code, error.message);
	}
	return fail(fallbackCode, fallback);
}

function validateOpenFlag(): number {
	const nonBlocking = typeof fsConstants.O_NONBLOCK === 'number' ? fsConstants.O_NONBLOCK : 0;
	return fsConstants.O_RDONLY | nonBlocking;
}

async function readImportFile(task: ReadImportFileTask): Promise<TransferWorkerResult> {
	const maxBytes = positiveLimit(task.maxBytes);
	const maxSessions = positiveLimit(task.maxSessions);
	if (maxBytes === null || maxSessions === null || typeof task.path !== 'string' || task.path.length === 0) {
		return fail('IMPORT_INVALID', 'The import request is invalid.');
	}
	let handle: FileHandle | undefined;
	try {
		try {
			handle = await open(task.path, validateOpenFlag());
		} catch {
			return fail('IMPORT_INVALID', 'The selected file could not be read.');
		}
		let stats;
		try {
			stats = await handle.stat();
		} catch {
			return fail('IMPORT_INVALID', 'The selected file could not be read.');
		}
		if (!stats.isFile()) {
			return fail('IMPORT_INVALID', 'The selected file is not a regular file.');
		}
		if (stats.size > maxBytes) {
			return fail('IMPORT_INVALID', 'The selected file is too large to import.');
		}
		const buffer = Buffer.allocUnsafe(maxBytes + 1);
		let total = 0;
		while (total < buffer.length) {
			let bytesRead: number;
			try {
				const result = await handle.read(buffer, total, buffer.length - total, null);
				bytesRead = result.bytesRead;
			} catch {
				return fail('IMPORT_INVALID', 'The selected file could not be read.');
			}
			if (bytesRead === 0) {
				break;
			}
			total += bytesRead;
		}
		if (total > maxBytes) {
			return fail('IMPORT_INVALID', 'The selected file is too large to import.');
		}
		const hasBom = total >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
		let text: string;
		try {
			text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(hasBom ? 3 : 0, total));
		} catch {
			return fail('IMPORT_INVALID', 'The selected file is not valid UTF-8.');
		}
		try {
			const data = parseExportDataText(text, { maxSessions });
			return { ok: true, value: data };
		} catch (error) {
			return safeDataTransferError(error, 'IMPORT_INVALID', 'The selected file is not valid Code Time Tracker export data.');
		}
	} finally {
		if (handle) {
			try {
				await handle.close();
			} catch {
				// The read result or failure is already decided; closing is best-effort.
			}
		}
	}
}

async function buildExportJson(task: BuildExportJsonTask): Promise<TransferWorkerResult> {
	const maxBytes = positiveLimit(task.maxBytes);
	const maxSessions = positiveLimit(task.maxSessions);
	if (
		maxBytes === null ||
		maxSessions === null ||
		typeof task.nowMs !== 'number' ||
		!Number.isFinite(task.nowMs) ||
		!Array.isArray(task.records)
	) {
		return fail('EXPORT_FAILED', 'The export request is invalid.');
	}
	if (task.records.length > maxSessions) {
		return fail('EXPORT_FAILED', 'The export contains too many sessions to create an importable file.');
	}
	try {
		const data = createExportData(task.records as readonly CodingSessionRecord[], new Date(task.nowMs));
		if (data.sessions.length > maxSessions) {
			return fail('EXPORT_FAILED', 'The export contains too many sessions to create an importable file.');
		}
		const json = serializeExportData(data);
		if (Buffer.byteLength(json, 'utf8') > maxBytes) {
			return fail('EXPORT_FAILED', 'The exported data is too large to create an importable file.');
		}
		return { ok: true, value: json };
	} catch (error) {
		return safeDataTransferError(error, 'EXPORT_FAILED', 'The export data could not be prepared.');
	}
}

async function handleTask(value: unknown): Promise<TransferWorkerResult> {
	if (!isPlainRecord(value) || typeof value.type !== 'string') {
		return fail('EXPORT_FAILED', 'The data transfer request is invalid.');
	}
	if (value.type === 'read-import-file') {
		return readImportFile(value as unknown as ReadImportFileTask);
	}
	if (value.type === 'build-export-json') {
		return buildExportJson(value as unknown as BuildExportJsonTask);
	}
	return fail('EXPORT_FAILED', 'The data transfer request is invalid.');
}

parentPort?.on('message', (value: unknown) => {
	void handleTask(value)
		.then((result: TransferWorkerResult) => {
			if (result.ok) {
				parentPort?.postMessage({ ok: true, value: result.value });
			} else {
				parentPort?.postMessage({ ok: false, code: result.code, message: result.message });
			}
		})
		.catch(() => {
			parentPort?.postMessage(fail('EXPORT_FAILED', 'The data transfer could not be completed.'));
		});
});
