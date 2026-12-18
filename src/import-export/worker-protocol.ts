import type { CodingSessionRecord } from '../storage/models';
import type { ExportData } from './format';

export interface ReadImportFileTask {
	readonly type: 'read-import-file';
	readonly path: string;
	readonly maxBytes: number;
	readonly maxSessions: number;
}

export interface BuildExportJsonTask {
	readonly type: 'build-export-json';
	readonly records: readonly CodingSessionRecord[];
	readonly nowMs: number;
	readonly maxBytes: number;
	readonly maxSessions: number;
}

export type TransferWorkerTask = ReadImportFileTask | BuildExportJsonTask;

export type TransferWorkerFailureCode = 'IMPORT_INVALID' | 'EXPORT_FAILED';

export type TransferWorkerResult =
	| { readonly ok: true; readonly value: ExportData | string }
	| { readonly ok: false; readonly code: TransferWorkerFailureCode; readonly message: string };

export const WORKER_UNEXPECTED_MESSAGE = 'The data transfer could not be completed.';
export const WORKER_TIMEOUT_MESSAGE = 'The data transfer timed out.';
export const WORKER_INVALID_RESPONSE_MESSAGE = 'The data transfer returned an invalid response.';
