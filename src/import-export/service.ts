import { randomBytes } from 'crypto';
import { promises as fs, realpathSync, statSync } from 'fs';
import * as path from 'path';
import { AppError, type AppErrorCode } from '../common/errors';
import { canonicalizePathForComparison, pathsEqualForComparison } from '../common/paths';
import type { Logger } from '../common/logger';
import type { CodingSessionRecord, ImportSessionInput, OwnerScope } from '../storage/models';
import { MAX_BATCH_SIZE } from '../storage/params';
import { normalizeLocalDateTime } from '../storage/time';
import { DataTransferError } from './errors';
import {
	MAX_TRANSFER_SESSIONS,
	toImportSessionInput,
	type ExportData,
	type ExportRange,
} from './format';
import { DEFAULT_TRANSFER_LIMITS, type TransferLimits, type TransferRunner } from './worker-client';

const IMPORT_BATCH_SIZE = MAX_BATCH_SIZE;
const INVALID_RANGE_MESSAGE = 'The export date range is invalid.';
const EXPORT_TOO_MANY_MESSAGE = 'The export contains too many sessions to create an importable file.';
const EXPORT_WRITE_MESSAGE = 'The export file could not be written.';
const EXPORT_PATH_MESSAGE = 'The selected export path is invalid.';
const EXPORT_PROTECTED_MESSAGE = 'The selected export path is not allowed.';
const EXPORT_LOCATION_CHANGED_MESSAGE = 'The export file location changed while writing.';
const IMPORT_PATH_MESSAGE = 'The selected file path is invalid.';
const IMPORT_INVALID_MESSAGE = 'The selected file could not be imported.';

interface ResolvedExportTarget {
	readonly path: string;
	readonly parentPath: string;
	readonly parentDev: number;
	readonly parentIno: number;
}

export interface DataTransferStorageClient {
	initialize(): Promise<void>;
	listSessionsForExport(
		startTime?: string,
		endTime?: string,
		limit?: number,
	): Promise<readonly CodingSessionRecord[]>;
	importSessions(
		records: readonly ImportSessionInput[],
		owner: OwnerScope,
	): Promise<{ readonly inserted: number; readonly skipped: number }>;
}

export interface DataTransferServiceOptions {
	readonly owner: () => OwnerScope;
	readonly protectedPaths?: readonly string[];
	readonly logger?: Pick<Logger, 'info' | 'warn'>;
	readonly now?: () => Date;
	readonly limits?: Partial<TransferLimits>;
}

export interface ExportResult {
	readonly exported: number;
}

export interface ImportResult {
	readonly total: number;
	readonly imported: number;
	readonly skipped: number;
	readonly failed: number;
}

export interface DataTransferService {
	exportToFile(targetPath: string, range?: ExportRange): Promise<ExportResult>;
	importFromFile(sourcePath: string): Promise<ImportResult>;
}

/** The active resolved database plus SQLite's sidecar files. */
export function databaseProtectionPaths(databasePath: string): readonly string[] {
	return [databasePath, `${databasePath}-journal`, `${databasePath}-wal`, `${databasePath}-shm`];
}

function sameFileIdentity(a: string, b: string): boolean {
	try {
		const left = statSync(a);
		const right = statSync(b);
		return left.dev === right.dev && left.ino !== 0 && left.ino === right.ino;
	} catch {
		return false;
	}
}

function isProtectedTargetPath(targetPath: string, protectedPaths: readonly string[]): boolean {
	let canonicalTarget: string;
	try {
		canonicalTarget = canonicalizePathForComparison(targetPath);
	} catch {
		return true;
	}
	for (const protectedPath of protectedPaths) {
		let canonicalProtected: string;
		try {
			canonicalProtected = canonicalizePathForComparison(protectedPath);
		} catch {
			return true;
		}
		if (pathsEqualForComparison(canonicalTarget, canonicalProtected)) {
			return true;
		}
		if (sameFileIdentity(targetPath, protectedPath)) {
			return true;
		}
	}
	return false;
}

function resolveExportTarget(targetPath: string, protectedPaths: readonly string[]): ResolvedExportTarget {
	if (!path.isAbsolute(targetPath) || targetPath.endsWith('/') || targetPath.endsWith('\\')) {
		throw new DataTransferError('EXPORT_FAILED', EXPORT_PATH_MESSAGE);
	}
	const base = path.basename(targetPath);
	if (base.length === 0 || base === '.' || base === '..') {
		throw new DataTransferError('EXPORT_FAILED', EXPORT_PATH_MESSAGE);
	}
	let parentPath: string;
	let parentStat;
	try {
		parentPath = realpathSync.native(path.dirname(targetPath));
		parentStat = statSync(parentPath);
	} catch {
		throw new DataTransferError('EXPORT_FAILED', EXPORT_WRITE_MESSAGE);
	}
	if (!parentStat.isDirectory()) {
		throw new DataTransferError('EXPORT_FAILED', EXPORT_WRITE_MESSAGE);
	}
	const canonicalTarget = path.join(parentPath, base);
	if (isProtectedTargetPath(canonicalTarget, protectedPaths)) {
		throw new DataTransferError('EXPORT_FAILED', EXPORT_PROTECTED_MESSAGE);
	}
	return {
		path: canonicalTarget,
		parentPath,
		parentDev: parentStat.dev,
		parentIno: parentStat.ino,
	};
}

function assertExportTargetUnchanged(
	resolved: ResolvedExportTarget,
	protectedPaths: readonly string[],
): void {
	let currentParent: string;
	let parentStat;
	try {
		currentParent = realpathSync.native(resolved.parentPath);
		parentStat = statSync(resolved.parentPath);
	} catch {
		throw new DataTransferError('EXPORT_FAILED', EXPORT_LOCATION_CHANGED_MESSAGE);
	}
	if (
		!pathsEqualForComparison(currentParent, resolved.parentPath) ||
		parentStat.dev !== resolved.parentDev ||
		parentStat.ino !== resolved.parentIno
	) {
		throw new DataTransferError('EXPORT_FAILED', EXPORT_LOCATION_CHANGED_MESSAGE);
	}
	if (isProtectedTargetPath(resolved.path, protectedPaths)) {
		throw new DataTransferError('EXPORT_FAILED', EXPORT_PROTECTED_MESSAGE);
	}
}

function safeLogError(error: unknown): AppError {
	if (error instanceof DataTransferError) {
		return error;
	}
	if (error instanceof AppError) {
		return new AppError({ code: error.code, message: 'Data transfer failed.' });
	}
	return new AppError({ code: 'UNKNOWN', message: 'Unexpected data transfer error.' });
}

function normalizeExportRange(range: ExportRange | undefined): ExportRange {
	if (range === undefined) {
		return {};
	}
	const normalizeBound = (value: unknown): string | undefined => {
		if (value === undefined) {
			return undefined;
		}
		if (typeof value !== 'string') {
			throw new DataTransferError('EXPORT_FAILED', INVALID_RANGE_MESSAGE);
		}
		const normalized = normalizeLocalDateTime(value);
		if (normalized === null) {
			throw new DataTransferError('EXPORT_FAILED', INVALID_RANGE_MESSAGE);
		}
		return normalized;
	};
	const startTime = normalizeBound(range.startTime);
	const endTime = normalizeBound(range.endTime);
	if (startTime !== undefined && endTime !== undefined && startTime >= endTime) {
		throw new DataTransferError('EXPORT_FAILED', INVALID_RANGE_MESSAGE);
	}
	return {
		...(startTime === undefined ? {} : { startTime }),
		...(endTime === undefined ? {} : { endTime }),
	};
}

function mergeLimits(limits: Partial<TransferLimits> | undefined): TransferLimits {
	function positive(value: unknown, fallback: number): number {
		return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback;
	}
	return {
		maxBytes: positive(limits?.maxBytes, DEFAULT_TRANSFER_LIMITS.maxBytes),
		maxSessions: positive(limits?.maxSessions, DEFAULT_TRANSFER_LIMITS.maxSessions),
	};
}

async function writeFileAtomically(
	resolved: ResolvedExportTarget,
	content: string,
	protectedPaths: readonly string[],
): Promise<void> {
	const base = path.basename(resolved.path);
	const tempPath = path.join(
		resolved.parentPath,
		`.${base}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`,
	);
	assertExportTargetUnchanged(resolved, protectedPaths);
	try {
		await fs.writeFile(tempPath, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
		assertExportTargetUnchanged(resolved, protectedPaths);
		await fs.rename(tempPath, resolved.path);
	} catch (error) {
		try {
			await fs.unlink(tempPath);
		} catch {
			// The temp file may never have been created.
		}
		if (error instanceof DataTransferError) {
			throw error;
		}
		throw new DataTransferError('EXPORT_FAILED', EXPORT_WRITE_MESSAGE);
	}
}

function safeOwner(owner: () => OwnerScope): OwnerScope {
	try {
		return owner();
	} catch {
		throw new DataTransferError('IMPORT_INVALID', IMPORT_INVALID_MESSAGE);
	}
}

function errorCode(error: unknown): AppErrorCode {
	return error instanceof AppError ? error.code : 'UNKNOWN';
}

export function createDataTransferService(
	client: DataTransferStorageClient,
	runner: TransferRunner,
	options: DataTransferServiceOptions,
): DataTransferService {
	const limits = mergeLimits(options.limits);
	const protectedPaths = options.protectedPaths ?? [];
	const now = options.now ?? (() => new Date());
	const logger = options.logger;

	return {
		async exportToFile(targetPath: string, range?: ExportRange): Promise<ExportResult> {
			if (typeof targetPath !== 'string' || targetPath.length === 0) {
				throw new DataTransferError('EXPORT_FAILED', EXPORT_PATH_MESSAGE);
			}
			const normalizedRange = normalizeExportRange(range);
			const resolvedTarget = resolveExportTarget(targetPath, protectedPaths);
			let records: readonly CodingSessionRecord[];
			try {
				await client.initialize();
				records = await client.listSessionsForExport(
					normalizedRange.startTime,
					normalizedRange.endTime,
					limits.maxSessions + 1,
				);
			} catch (error) {
				logger?.warn('Export query failed.', safeLogError(error));
				if (error instanceof AppError) {
					throw error;
				}
				throw new DataTransferError('EXPORT_FAILED', 'The export could not be completed.');
			}
			if (records.length > limits.maxSessions) {
				throw new DataTransferError('EXPORT_FAILED', EXPORT_TOO_MANY_MESSAGE);
			}
			let json: string;
			try {
				json = await runner.buildExportJson(records, now().getTime(), limits);
			} catch (error) {
				logger?.warn('Export serialization failed.', safeLogError(error));
				if (error instanceof DataTransferError) {
					throw error;
				}
				throw new DataTransferError('EXPORT_FAILED', 'The export data could not be prepared.');
			}
			await writeFileAtomically(resolvedTarget, json, protectedPaths);
			logger?.info(`Exported ${records.length} sessions.`);
			return { exported: records.length };
		},

		async importFromFile(sourcePath: string): Promise<ImportResult> {
			if (typeof sourcePath !== 'string' || sourcePath.length === 0) {
				throw new DataTransferError('IMPORT_INVALID', IMPORT_PATH_MESSAGE);
			}
			let data: ExportData;
			try {
				data = await runner.readImportFile(sourcePath, limits);
			} catch (error) {
				logger?.warn('Import file validation failed.', safeLogError(error));
				if (error instanceof DataTransferError) {
					throw error;
				}
				throw new DataTransferError('IMPORT_INVALID', IMPORT_INVALID_MESSAGE);
			}
			if (data.sessions.length > limits.maxSessions) {
				throw new DataTransferError('IMPORT_INVALID', 'The export contains too many sessions.');
			}
			let records: ImportSessionInput[];
			try {
				records = data.sessions.map(toImportSessionInput);
			} catch {
				throw new DataTransferError('IMPORT_INVALID', IMPORT_INVALID_MESSAGE);
			}
			const owner = safeOwner(options.owner);
			try {
				await client.initialize();
			} catch (error) {
				logger?.warn('Import database initialization failed.', safeLogError(error));
				if (error instanceof AppError) {
					throw error;
				}
				throw new DataTransferError('IMPORT_INVALID', IMPORT_INVALID_MESSAGE);
			}
			let imported = 0;
			let skipped = 0;
			for (let offset = 0; offset < records.length; offset += IMPORT_BATCH_SIZE) {
				const chunk = records.slice(offset, offset + IMPORT_BATCH_SIZE);
				try {
					const result = await client.importSessions(chunk, owner);
					imported += result.inserted;
					skipped += result.skipped;
				} catch (error) {
					const code = errorCode(error);
					logger?.warn('Import batch failed.', safeLogError(error));
					if (imported > 0) {
						throw new DataTransferError(
							code,
							`Import stopped after importing ${imported} of ${records.length} sessions. Retry to continue.`,
							imported,
						);
					}
					if (error instanceof AppError) {
						throw error;
					}
					throw new DataTransferError('IMPORT_INVALID', IMPORT_INVALID_MESSAGE);
				}
			}
			logger?.info(`Imported ${imported} sessions and skipped ${skipped} duplicates.`);
			return { total: records.length, imported, skipped, failed: 0 };
		},
	};
}
