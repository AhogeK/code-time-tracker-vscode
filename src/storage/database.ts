import { existsSync } from 'fs';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from '../common/errors';
import { checkSchema, schemaFailureError, type ObservedColumn, type SchemaCheckResult } from './schema-contract';

export const DEFAULT_BUSY_TIMEOUT_MS = 2000;

const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;

/**
 * True when the SQLite error means another connection holds a conflicting lock.
 * node:sqlite exposes the native SQLite errcode (5 BUSY / 6 LOCKED) on its errors;
 * message matching covers hosts that only surface the text.
 */
export function isSqliteBusyError(error: unknown): boolean {
	if (typeof error !== 'object' || error === null) {
		return false;
	}
	if ('errcode' in error && (error.errcode === SQLITE_BUSY || error.errcode === SQLITE_LOCKED)) {
		return true;
	}
	if ('message' in error && typeof error.message === 'string') {
		return /database is locked|database table is locked/i.test(error.message);
	}
	return false;
}

export interface OpenDatabaseOptions {
	readonly readOnly?: boolean;
	readonly busyTimeoutMs?: number;
}

function readString(row: unknown, field: string): string {
	if (typeof row === 'object' && row !== null) {
		for (const [key, value] of Object.entries(row)) {
			if (key === field) {
				if (typeof value === 'string') {
					return value;
				}
				throw new AppError({ code: 'DATABASE_ERROR', message: `Unexpected SQLite value for field '${field}'.` });
			}
		}
	}
	throw new AppError({ code: 'DATABASE_ERROR', message: `Unexpected SQLite row without field '${field}'.` });
}

/**
 * Opens an existing shared database. Never creates the file or schema; when the file is
 * missing the caller gets an actionable error instead of an empty database.
 *
 * `DatabaseSync` is synchronous and blocks the calling thread while waiting on a lock
 * (`timeout`). P1 must run storage work off the extension-host main thread (worker or
 * serialized background job); UI-thread callers keep the timeout short.
 */
export function openExistingDatabase(databasePath: string, options: OpenDatabaseOptions = {}): DatabaseSync {
	if (!existsSync(databasePath)) {
		throw new AppError({
			code: 'DATABASE_NOT_FOUND',
			message: 'Shared database not found.',
			hint: 'Open the Code Time Tracker plugin in a JetBrains IDE once to initialize the shared database (~/.config/code-time-tracker/coding_data.db on macOS/Linux, %APPDATA%\\code-time-tracker on Windows), then reload this window.',
		});
	}
	try {
		return new DatabaseSync(databasePath, {
			readOnly: options.readOnly ?? false,
			timeout: options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS,
		});
	} catch (cause) {
		throw new AppError({
			code: 'DATABASE_ERROR',
			message: 'Cannot open the shared database.',
			hint: 'Check file permissions and that the database file is readable.',
			cause,
		});
	}
}

/** Reads the schema of an open connection without mutating it. */
export function inspectSchema(database: DatabaseSync): SchemaCheckResult {
	const tableRows = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
	const indexRows = database.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all();
	const tables = new Map<string, readonly ObservedColumn[]>();
	for (const row of tableRows) {
		const tableName = readString(row, 'name');
		if (tableName.startsWith('sqlite_')) {
			continue;
		}
		const columnRows = database.prepare(`PRAGMA table_info(${tableName})`).all();
		const columns: ObservedColumn[] = columnRows.map((columnRow) => ({
			name: readString(columnRow, 'name'),
			type: readString(columnRow, 'type'),
		}));
		tables.set(tableName, columns);
	}
	const indexes = indexRows.map((row) => readString(row, 'name'));
	return checkSchema(tables, indexes);
}

/** Opens the shared database and throws an actionable error when its schema is incompatible. */
export function openCompatibleDatabase(databasePath: string, options: OpenDatabaseOptions = {}): DatabaseSync {
	const database = openExistingDatabase(databasePath, options);
	let handedOver = false;
	try {
		const failure = schemaFailureError(inspectSchema(database));
		if (failure) {
			throw failure;
		}
		handedOver = true;
		return database;
	} finally {
		if (!handedOver) {
			database.close();
		}
	}
}
