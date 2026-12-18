import { randomUUID } from 'crypto';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from '../common/errors';
import { isSqliteBusyError } from './database';
import {
	MAX_EXPORT_QUERY_LIMIT,
	type BoundOwnerScope,
	type CodingSessionRecord,
	type ImportSessionInput,
	type NewSessionInput,
	type OwnerScope,
	type SessionCheckpointInput,
	type SyncedMarkRow,
	type SyncedSessionInput,
} from './models';
import type { StatsRow } from '../stats/models';
import { formatLocalDateTime, isValidSessionInterval, normalizeLocalDateTime } from './time';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUSY_DELAYS_MS = [0, 50, 100];
const MAX_BATCH_SIZE = 1000;

const SESSION_COLUMNS = `
	session_uuid AS sessionUuid, user_id AS userId, project_name AS projectName,
	language, platform, ide_name AS ideName, ide_version AS ideVersion,
	start_time AS startTime, end_time AS endTime, last_modified AS lastModified,
	is_deleted AS isDeleted, is_synced AS isSynced, synced_at AS syncedAt,
	sync_version AS syncVersion, owner_user_id AS ownerUserId
`;

function field(row: unknown, name: string): unknown {
	if (typeof row === 'object' && row !== null) {
		for (const [key, value] of Object.entries(row)) {
			if (key === name) {
				return value;
			}
		}
	}
	throw new AppError({ code: 'DATABASE_ERROR', message: `Missing SQLite field '${name}'.` });
}

function readString(row: unknown, name: string): string {
	const value = field(row, name);
	if (typeof value !== 'string') {
		throw new AppError({ code: 'DATABASE_ERROR', message: `Invalid SQLite string field '${name}'.` });
	}
	return value;
}

function readOptionalString(row: unknown, name: string): string | null {
	const value = field(row, name);
	if (value === null) {
		return null;
	}
	if (typeof value !== 'string') {
		throw new AppError({ code: 'DATABASE_ERROR', message: `Invalid SQLite string field '${name}'.` });
	}
	return value;
}

function readNumber(row: unknown, name: string): number {
	const value = field(row, name);
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		throw new AppError({ code: 'DATABASE_ERROR', message: `Invalid SQLite number field '${name}'.` });
	}
	return value;
}

function mapSession(row: unknown): CodingSessionRecord {
	return {
		sessionUuid: readString(row, 'sessionUuid'),
		userId: readString(row, 'userId'),
		projectName: readString(row, 'projectName'),
		language: readString(row, 'language'),
		platform: readString(row, 'platform'),
		ideName: readString(row, 'ideName'),
		ideVersion: readOptionalString(row, 'ideVersion'),
		startTime: readString(row, 'startTime'),
		endTime: readString(row, 'endTime'),
		lastModified: readString(row, 'lastModified'),
		isDeleted: readNumber(row, 'isDeleted') === 1,
		isSynced: readNumber(row, 'isSynced') === 1,
		syncedAt: readOptionalString(row, 'syncedAt'),
		syncVersion: readNumber(row, 'syncVersion'),
		ownerUserId: readOptionalString(row, 'ownerUserId'),
	};
}

function ownerValue(owner: OwnerScope): string | null {
	return owner.kind === 'bound' ? owner.userId : null;
}

function ownerPredicate(owner: OwnerScope): { readonly sql: string; readonly params: readonly string[] } {
	return owner.kind === 'bound'
		? { sql: ' AND (owner_user_id = ? OR owner_user_id IS NULL)', params: [owner.userId] }
		: { sql: '', params: [] };
}

function requireTimestamp(value: string, label: string): string {
	const normalized = normalizeLocalDateTime(value);
	if (normalized === null) {
		throw new AppError({ code: 'CONFIG_INVALID', message: `Invalid ${label} timestamp.` });
	}
	return normalized;
}

function requireNonEmpty(value: string, label: string): string {
	if (value.trim().length === 0) {
		throw new AppError({ code: 'CONFIG_INVALID', message: `${label} must not be empty.` });
	}
	return value;
}

function requireBatch<T>(values: readonly T[], label: string): void {
	if (values.length > MAX_BATCH_SIZE) {
		throw new AppError({
			code: 'CONFIG_INVALID',
			message: `${label} exceeds the batch limit of ${MAX_BATCH_SIZE}.`,
		});
	}
}

function sleepWorker(milliseconds: number): void {
	if (milliseconds <= 0) {
		return;
	}
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function withTransaction<T>(db: DatabaseSync, run: () => T): T {
	// A busy BEGIN never started a transaction; let the retry wrapper classify it.
	db.exec('BEGIN IMMEDIATE');
	try {
		const result = run();
		db.exec('COMMIT');
		return result;
	} catch (error) {
		try {
			db.exec('ROLLBACK');
		} catch (rollbackError) {
			const rollbackMessage = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
			if (!/no transaction is active/i.test(rollbackMessage)) {
				// A real rollback failure leaves the transaction state unknown; do not reuse the connection.
				try {
					db.close();
				} catch {
					// Connection already unusable.
				}
			}
		}
		throw error;
	}
}

function withWriteTransaction<T>(db: DatabaseSync, run: () => T): T {
	for (let attempt = 0; attempt < BUSY_DELAYS_MS.length; attempt++) {
		sleepWorker(BUSY_DELAYS_MS[attempt]);
		try {
			return withTransaction(db, run);
		} catch (error) {
			if (!isSqliteBusyError(error)) {
				throw error;
			}
			if (attempt === BUSY_DELAYS_MS.length - 1) {
				throw new AppError({
					code: 'DATABASE_LOCKED',
					message: 'Shared database stayed locked after retries.',
					hint: 'Close other programs writing to the shared database and try again.',
					cause: error,
				});
			}
		}
	}
	throw new AppError({
		code: 'DATABASE_LOCKED',
		message: 'Shared database stayed locked after retries.',
		hint: 'Close other programs writing to the shared database and try again.',
	});
}

function ensureInstallationId(db: DatabaseSync, fallbackId: string, now: string): string {
	const appUserRows = db.prepare('SELECT user_id FROM app_user ORDER BY created_at, user_id LIMIT 1').all();
	if (appUserRows.length > 0) {
		const existing = readOptionalString(appUserRows[0], 'user_id');
		if (existing) {
			return existing;
		}
	}
	const legacyRows = db
		.prepare('SELECT user_id FROM coding_sessions WHERE user_id IS NOT NULL ORDER BY start_time, session_uuid')
		.all();
	let legacy: string | null = null;
	for (const row of legacyRows) {
		const value = readOptionalString(row, 'user_id');
		if (value && UUID_PATTERN.test(value)) {
			legacy = value;
			break;
		}
	}
	const candidate = legacy ?? fallbackId;
	db.prepare('INSERT OR IGNORE INTO app_user(user_id, created_at) VALUES (?, ?)').run(candidate, now);
	const afterInsert = db.prepare('SELECT user_id FROM app_user ORDER BY created_at, user_id LIMIT 1').all();
	const confirmed = afterInsert.length > 0 ? readOptionalString(afterInsert[0], 'user_id') : null;
	if (!confirmed) {
		throw new AppError({ code: 'DATABASE_ERROR', message: 'Could not persist the installation id.' });
	}
	return confirmed;
}

function findSession(db: DatabaseSync, sessionUuid: string): CodingSessionRecord | undefined {
	const rows = db.prepare(`SELECT ${SESSION_COLUMNS} FROM coding_sessions WHERE session_uuid = ?`).all(sessionUuid);
	return rows.length > 0 ? mapSession(rows[0]) : undefined;
}

export function getOrCreateInstallationId(db: DatabaseSync): string {
	const fallbackId = randomUUID();
	const now = formatLocalDateTime(new Date());
	return withWriteTransaction(db, () => ensureInstallationId(db, fallbackId, now));
}

export function insertSession(
	db: DatabaseSync,
	input: NewSessionInput,
	owner: OwnerScope,
): CodingSessionRecord {
	if (!isValidSessionInterval(input.startTime, input.endTime)) {
		throw new AppError({
			code: 'DATABASE_ERROR',
			message: 'end time must be after start time.',
			hint: 'Degenerate sessions are skipped by every statistics view.',
		});
	}
	requireNonEmpty(input.projectName, 'projectName');
	requireNonEmpty(input.language, 'language');
	const startTime = requireTimestamp(input.startTime, 'start');
	const endTime = requireTimestamp(input.endTime, 'end');
	const sessionUuid = randomUUID();
	const now = formatLocalDateTime(new Date());
	const fallbackId = randomUUID();
	return withWriteTransaction(db, () => {
		const userId = ensureInstallationId(db, fallbackId, now);
		db.prepare(`
			INSERT INTO coding_sessions(
				session_uuid, user_id, project_name, language, platform, ide_name, ide_version,
				start_time, end_time, last_modified, is_deleted, is_synced, sync_version, owner_user_id
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?)
		`).run(
			sessionUuid,
			userId,
			input.projectName,
			input.language,
			input.platform,
			input.ideName,
			input.ideVersion ?? null,
			startTime,
			endTime,
			now,
			ownerValue(owner),
		);
		const inserted = findSession(db, sessionUuid);
		if (!inserted) {
			throw new AppError({ code: 'SESSION_CONFLICT', message: 'Inserted session could not be read back.' });
		}
		return inserted;
	});
}

/**
 * Stores a tracking checkpoint under the caller-provided session identity.
 *
 * The tracker owns the session UUID, so a checkpoint updates the existing row instead of
 * inserting a second one. Writes are fail-closed: a checkpoint may only touch a row this
 * installation created that no other account owns. `last_modified` is the write timestamp and
 * `sync_version` grows only when the session content actually changed.
 */
export function saveSessionCheckpoint(
	db: DatabaseSync,
	input: SessionCheckpointInput,
	owner: OwnerScope,
): CodingSessionRecord {
	const sessionUuid = input.sessionUuid.trim().toLowerCase();
	if (!UUID_PATTERN.test(sessionUuid)) {
		throw new AppError({ code: 'CONFIG_INVALID', message: 'sessionUuid must be a UUID.' });
	}
	requireNonEmpty(input.projectName, 'projectName');
	requireNonEmpty(input.language, 'language');
	requireNonEmpty(input.platform, 'platform');
	requireNonEmpty(input.ideName, 'ideName');
	if (!Number.isInteger(input.startTimeMs) || input.startTimeMs < 0) {
		throw new AppError({ code: 'CONFIG_INVALID', message: 'startTimeMs must be a non-negative integer.' });
	}
	if (!Number.isInteger(input.endTimeMs) || input.endTimeMs < 0) {
		throw new AppError({ code: 'CONFIG_INVALID', message: 'endTimeMs must be a non-negative integer.' });
	}
	const startTime = formatLocalDateTime(new Date(input.startTimeMs));
	const endTime = formatLocalDateTime(new Date(input.endTimeMs));
	if (!isValidSessionInterval(startTime, endTime)) {
		throw new AppError({
			code: 'CONFIG_INVALID',
			message: 'end time must be after start time.',
			hint: 'Degenerate sessions are skipped by every statistics view.',
		});
	}
	const now = formatLocalDateTime(new Date());
	const fallbackId = randomUUID();
	return withWriteTransaction(db, () => {
		const installationId = ensureInstallationId(db, fallbackId, now);
		const existing = findSession(db, sessionUuid);
		if (existing) {
			if (existing.isDeleted) {
				throw new AppError({
					code: 'SESSION_CONFLICT',
					message: 'Session is deleted and cannot be checkpointed.',
				});
			}
			if (existing.userId !== installationId) {
				throw new AppError({
					code: 'SESSION_CONFLICT',
					message: 'Session belongs to a different installation id.',
					hint: 'Import the session again so it carries this installation id.',
				});
			}
			if (existing.ownerUserId !== null && existing.ownerUserId !== ownerValue(owner)) {
				throw new AppError({
					code: 'SESSION_CONFLICT',
					message: 'Session belongs to another account.',
					hint: 'Switch the account that owns this session before recording new activity.',
				});
			}
			const claimedOwner = ownerValue(owner) ?? existing.ownerUserId;
			if (claimedOwner !== existing.ownerUserId) {
				db.prepare('UPDATE coding_sessions SET owner_user_id = ? WHERE session_uuid = ?').run(
					claimedOwner,
					sessionUuid,
				);
			}
			const effectiveEnd = existing.endTime > endTime ? existing.endTime : endTime;
			if (effectiveEnd === existing.endTime) {
				const claimed = findSession(db, sessionUuid);
				if (!claimed) {
					throw new AppError({
						code: 'SESSION_CONFLICT',
						message: 'Checkpointed session could not be read back.',
					});
				}
				return claimed;
			}
			const result = db
				.prepare(
					`UPDATE coding_sessions
					 SET end_time = ?, last_modified = ?, is_synced = 0, synced_at = NULL,
					     sync_version = sync_version + 1, owner_user_id = ?
					 WHERE session_uuid = ? AND is_deleted = 0`,
				)
				.run(effectiveEnd, now, claimedOwner, sessionUuid);
			if (Number(result.changes) === 0) {
				throw new AppError({
					code: 'SESSION_CONFLICT',
					message: 'Session checkpoint could not be applied.',
				});
			}
			const updated = findSession(db, sessionUuid);
			if (!updated) {
				throw new AppError({
					code: 'SESSION_CONFLICT',
					message: 'Checkpointed session could not be read back.',
				});
			}
			return updated;
		}
		db.prepare(`
			INSERT INTO coding_sessions(
				session_uuid, user_id, project_name, language, platform, ide_name, ide_version,
				start_time, end_time, last_modified, is_deleted, is_synced, synced_at, sync_version, owner_user_id
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, 0, ?)
		`).run(
			sessionUuid,
			installationId,
			input.projectName,
			input.language,
			input.platform,
			input.ideName,
			input.ideVersion ?? null,
			startTime,
			endTime,
			now,
			ownerValue(owner),
		);
		const inserted = findSession(db, sessionUuid);
		if (!inserted) {
			throw new AppError({ code: 'DATABASE_ERROR', message: 'Inserted session could not be read back.' });
		}
		return inserted;
	});
}

/** Unfiltered identity lookup; documented for the P7 sync applier only. */
export function findBySessionUuid(db: DatabaseSync, sessionUuid: string): CodingSessionRecord | null {
	return findSession(db, sessionUuid) ?? null;
}

export function findBySessionUuidForOwner(
	db: DatabaseSync,
	sessionUuid: string,
	owner: OwnerScope,
): CodingSessionRecord | null {
	const predicate = ownerPredicate(owner);
	const rows = db
		.prepare(`SELECT ${SESSION_COLUMNS} FROM coding_sessions WHERE session_uuid = ? AND is_deleted = 0${predicate.sql}`)
		.all(sessionUuid, ...predicate.params);
	return rows.length > 0 ? mapSession(rows[0]) : null;
}

/** Unfiltered batch lookup for P7 pull pages; missing ids are omitted. */
export function findBySessionUuids(db: DatabaseSync, sessionUuids: readonly string[]): readonly CodingSessionRecord[] {
	requireBatch(sessionUuids, 'sessionUuids');
	if (sessionUuids.length === 0) {
		return [];
	}
	const placeholders = sessionUuids.map(() => '?').join(', ');
	const rows = db
		.prepare(`SELECT ${SESSION_COLUMNS} FROM coding_sessions WHERE session_uuid IN (${placeholders})`)
		.all(...sessionUuids);
	return rows.map(mapSession);
}

function normalizedTimeSql(column: 'start_time' | 'end_time'): string {
	return `(CASE WHEN length(${column}) = 16 THEN ${column} || ':00' ELSE substr(${column}, 1, 19) END)`;
}

function overlapClause(
	startNorm: string | null,
	endNorm: string | null,
): { readonly sql: string; readonly params: readonly string[] } {
	const startExpr = normalizedTimeSql('start_time');
	const endExpr = normalizedTimeSql('end_time');
	if (startNorm !== null && endNorm !== null) {
		return {
			sql: ` AND start_time < ? AND ${startExpr} < ? AND ${endExpr} > ?`,
			params: [endNorm, endNorm, startNorm],
		};
	}
	if (startNorm !== null) {
		return { sql: ` AND ${endExpr} > ?`, params: [startNorm] };
	}
	if (endNorm !== null) {
		return { sql: ` AND start_time < ? AND ${startExpr} < ?`, params: [endNorm, endNorm] };
	}
	return { sql: '', params: [] };
}

export function buildTimeRangeStatement(
	startNorm: string,
	endNorm: string,
	owner: OwnerScope,
): { readonly sql: string; readonly params: readonly string[] } {
	const predicate = ownerPredicate(owner);
	const overlap = overlapClause(startNorm, endNorm);
	return {
		sql: `SELECT ${SESSION_COLUMNS} FROM coding_sessions
			 WHERE is_deleted = 0${overlap.sql}${predicate.sql}
			 ORDER BY start_time, session_uuid`,
		params: [...overlap.params, ...predicate.params],
	};
}

export function buildDirtyStatement(owner: OwnerScope): { readonly sql: string; readonly params: readonly string[] } {
	const predicate = ownerPredicate(owner);
	return {
		sql: `SELECT ${SESSION_COLUMNS} FROM coding_sessions
			 WHERE is_deleted = 0 AND is_synced = 0${predicate.sql}
			 ORDER BY last_modified, session_uuid`,
		params: [...predicate.params],
	};
}

export function listByTimeRange(
	db: DatabaseSync,
	startTime: string,
	endTime: string,
	owner: OwnerScope,
): readonly CodingSessionRecord[] {
	const startNorm = requireTimestamp(startTime, 'range start');
	const endNorm = requireTimestamp(endTime, 'range end');
	if (startNorm >= endNorm) {
		return [];
	}
	const statement = buildTimeRangeStatement(startNorm, endNorm, owner);
	const rows = db.prepare(statement.sql).all(...statement.params);
	return rows.map(mapSession);
}

/** P5-only unfiltered export read; active rows, optional overlap range and bounded limit. */
export function listSessionsForExport(
	db: DatabaseSync,
	startTime?: string,
	endTime?: string,
	limit?: number,
): readonly CodingSessionRecord[] {
	if (
		limit !== undefined &&
		(typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_EXPORT_QUERY_LIMIT)
	) {
		throw new AppError({ code: 'CONFIG_INVALID', message: 'Invalid export limit.' });
	}
	const startNorm = startTime === undefined ? null : requireTimestamp(startTime, 'export start');
	const endNorm = endTime === undefined ? null : requireTimestamp(endTime, 'export end');
	if (startNorm !== null && endNorm !== null && startNorm >= endNorm) {
		return [];
	}
	const overlap = overlapClause(startNorm, endNorm);
	const limitClause = limit === undefined ? '' : ' LIMIT ?';
	const params: Array<string | number> =
		limit === undefined ? [...overlap.params] : [...overlap.params, limit];
	const rows = db
		.prepare(
			`SELECT ${SESSION_COLUMNS} FROM coding_sessions WHERE is_deleted = 0${overlap.sql} ORDER BY start_time, session_uuid${limitClause}`,
		)
		.all(...params);
	return rows.map(mapSession);
}

/**
 * Compact projection statement for local statistics: active rows visible to the owner scope only.
 * No SQL ORDER BY — the pure statistics layer sorts deterministically in memory. Exported so the
 * performance test EXPLAINs the production statement. An optional `projectName` filter is always
 * parameter-bound (owner predicate parameters first, then the exact project name).
 */
export function buildSessionFactsForStatsStatement(
	owner: OwnerScope,
	projectName?: string,
): {
	readonly sql: string;
	readonly params: readonly string[];
} {
	const predicate = ownerPredicate(owner);
	const projectClause = projectName === undefined ? '' : ' AND project_name = ?';
	const params = projectName === undefined ? predicate.params : [...predicate.params, projectName];
	return {
		sql: `SELECT session_uuid AS sessionUuid, start_time AS startTime, end_time AS endTime,
			        project_name AS projectName, language
			 FROM coding_sessions WHERE is_deleted = 0${predicate.sql}${projectClause}`,
		params,
	};
}

export function listSessionFactsForStats(
	db: DatabaseSync,
	owner: OwnerScope,
	projectName?: string,
): readonly StatsRow[] {
	const statement = buildSessionFactsForStatsStatement(owner, projectName);
	const rows = db.prepare(statement.sql).all(...statement.params);
	return rows.map((row) => ({
		sessionUuid: readString(row, 'sessionUuid'),
		startTime: readString(row, 'startTime'),
		endTime: readString(row, 'endTime'),
		projectName: readString(row, 'projectName'),
		language: readString(row, 'language'),
	}));
}

export function listDirty(db: DatabaseSync, owner: OwnerScope): readonly CodingSessionRecord[] {
	const statement = buildDirtyStatement(owner);
	const rows = db.prepare(statement.sql).all(...statement.params);
	return rows.map(mapSession);
}

export function markSynced(
	db: DatabaseSync,
	sessionUuids: readonly string[],
	owner: BoundOwnerScope,
	syncedAt: string,
): number {
	if (sessionUuids.length === 0) {
		return 0;
	}
	requireBatch(sessionUuids, 'sessionUuids');
	const normalizedAt = requireTimestamp(syncedAt, 'syncedAt');
	const predicate = ownerPredicate(owner);
	const ownedValue = ownerValue(owner);
	return withWriteTransaction(db, () => {
		const placeholders = sessionUuids.map(() => '?').join(', ');
		const result = db
			.prepare(
				`UPDATE coding_sessions SET is_synced = 1, synced_at = ?, owner_user_id = ?
				 WHERE session_uuid IN (${placeholders}) AND is_deleted = 0${predicate.sql}`,
			)
			.run(normalizedAt, ownedValue, ...sessionUuids, ...predicate.params);
		return Number(result.changes);
	});
}

export function markSyncedIfUnchanged(
	db: DatabaseSync,
	rows: readonly SyncedMarkRow[],
	owner: BoundOwnerScope,
	syncedAt: string,
): number {
	requireBatch(rows, 'rows');
	const normalizedAt = requireTimestamp(syncedAt, 'syncedAt');
	if (rows.length === 0) {
		return 0;
	}
	const predicate = ownerPredicate(owner);
	const ownedValue = ownerValue(owner);
	return withWriteTransaction(db, () => {
		const statement = db.prepare(
			`UPDATE coding_sessions
			 SET is_synced = 1, synced_at = ?, owner_user_id = ?
			 WHERE session_uuid = ? AND is_deleted = 0 AND sync_version = ? AND last_modified = ?${predicate.sql}`,
		);
		let count = 0;
		for (const row of rows) {
			const result = statement.run(
				normalizedAt,
				ownedValue,
				row.sessionUuid,
				row.syncVersion,
				row.lastModified,
				...predicate.params,
			);
			count += Number(result.changes);
		}
		return count;
	});
}

export function markDeleted(db: DatabaseSync, sessionUuid: string, owner: BoundOwnerScope): boolean {
	const predicate = ownerPredicate(owner);
	return withWriteTransaction(db, () => {
		const result = db
			.prepare(
				`UPDATE coding_sessions SET is_deleted = 1
				 WHERE session_uuid = ? AND is_deleted = 0 AND is_synced = 1${predicate.sql}`,
			)
			.run(sessionUuid, ...predicate.params);
		return Number(result.changes) > 0;
	});
}

export function upsertSyncedSessions(
	db: DatabaseSync,
	records: readonly SyncedSessionInput[],
	ownerUserId: string,
): { readonly applied: number; readonly skipped: number } {
	requireBatch(records, 'records');
	requireNonEmpty(ownerUserId, 'ownerUserId');
	const valid: SyncedSessionInput[] = [];
	for (const record of records) {
		if (!isValidSessionInterval(record.startTime, record.endTime)) {
			continue;
		}
		const startTime = normalizeLocalDateTime(record.startTime);
		const endTime = normalizeLocalDateTime(record.endTime);
		const lastModified = normalizeLocalDateTime(record.lastModified);
		const syncedAt = normalizeLocalDateTime(record.syncedAt);
		if (startTime === null || endTime === null || lastModified === null || syncedAt === null) {
			continue;
		}
		valid.push({ ...record, startTime, endTime, lastModified, syncedAt });
	}
	const now = formatLocalDateTime(new Date());
	const fallbackId = randomUUID();
	const applied = withWriteTransaction(db, () => {
		const installationId = ensureInstallationId(db, fallbackId, now);
		const statement = db.prepare(`
			INSERT INTO coding_sessions(
				session_uuid, user_id, project_name, language, platform, ide_name, ide_version,
				start_time, end_time, last_modified, is_synced, synced_at, sync_version, owner_user_id
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
			ON CONFLICT(session_uuid) DO UPDATE SET
				project_name = excluded.project_name,
				language = excluded.language,
				ide_name = excluded.ide_name,
				ide_version = excluded.ide_version,
				start_time = excluded.start_time,
				end_time = excluded.end_time,
				last_modified = excluded.last_modified,
				is_synced = 1,
				synced_at = excluded.synced_at,
				sync_version = excluded.sync_version,
				owner_user_id = excluded.owner_user_id,
				is_deleted = 0
			WHERE coding_sessions.is_synced = 1
				AND (coding_sessions.owner_user_id IS NULL OR coding_sessions.owner_user_id = excluded.owner_user_id)
		`);
		let count = 0;
		for (const record of valid) {
			const result = statement.run(
				record.sessionUuid,
				installationId,
				record.projectName,
				record.language,
				record.platform,
				record.ideName,
				record.ideVersion ?? null,
				record.startTime,
				record.endTime,
				record.lastModified,
				record.syncedAt,
				record.syncVersion,
				ownerUserId,
			);
			count += Number(result.changes);
		}
		return count;
	});
	return { applied, skipped: records.length - applied };
}

export function importSessions(
	db: DatabaseSync,
	records: readonly ImportSessionInput[],
	owner: OwnerScope,
): { readonly inserted: number; readonly skipped: number } {
	requireBatch(records, 'records');
	const normalized = records.map((record) => {
		requireNonEmpty(record.sessionUuid, 'sessionUuid');
		requireNonEmpty(record.userId, 'userId');
		if (!isValidSessionInterval(record.startTime, record.endTime)) {
			throw new AppError({ code: 'DATABASE_ERROR', message: 'end time must be after start time.' });
		}
		return {
			...record,
			startTime: requireTimestamp(record.startTime, 'start'),
			endTime: requireTimestamp(record.endTime, 'end'),
			lastModified: requireTimestamp(record.lastModified, 'lastModified'),
		};
	});
	const ownerId = ownerValue(owner);
	return withWriteTransaction(db, () => {
		const keys = normalized.map((record) => record.sessionUuid.toLowerCase());
		const existing = new Set<string>();
		if (keys.length > 0) {
			const placeholders = keys.map(() => '?').join(', ');
			const collisionRows = db
				.prepare(
					`SELECT session_uuid AS sessionUuid FROM coding_sessions WHERE lower(session_uuid) IN (${placeholders})`,
				)
				.all(...keys);
			for (const row of collisionRows) {
				existing.add(readString(row, 'sessionUuid').toLowerCase());
			}
		}
		const statement = db.prepare(`
			INSERT OR IGNORE INTO coding_sessions(
				session_uuid, user_id, project_name, language, platform, ide_name, ide_version,
				start_time, end_time, last_modified, is_deleted, is_synced, owner_user_id
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)
		`);
		let inserted = 0;
		for (const record of normalized) {
			const key = record.sessionUuid.toLowerCase();
			if (existing.has(key)) {
				continue;
			}
			const result = statement.run(
				record.sessionUuid,
				record.userId,
				record.projectName,
				record.language,
				record.platform,
				record.ideName,
				record.ideVersion ?? null,
				record.startTime,
				record.endTime,
				record.lastModified,
				ownerId,
			);
			const changed = Number(result.changes);
			if (changed > 0) {
				existing.add(key);
				inserted += changed;
			}
		}
		return { inserted, skipped: normalized.length - inserted };
	});
}

export function switchAccount(
	db: DatabaseSync,
	previousUserId: string,
	installationId: string,
	deviceId: string,
	syncedAt: string,
): { readonly claimed: number; readonly markedSynced: number; readonly cursorRowsDeleted: number } {
	requireNonEmpty(previousUserId, 'previousUserId');
	requireNonEmpty(installationId, 'installationId');
	requireNonEmpty(deviceId, 'deviceId');
	const normalizedAt = requireTimestamp(syncedAt, 'syncedAt');
	return withWriteTransaction(db, () => {
		const claimedResult = db
			.prepare('UPDATE coding_sessions SET owner_user_id = ? WHERE owner_user_id IS NULL')
			.run(previousUserId);
		const markedResult = db
			.prepare(
				`UPDATE coding_sessions SET is_synced = 1, synced_at = ?, owner_user_id = ?
				 WHERE is_synced = 0 AND (owner_user_id IS NULL OR owner_user_id = ?)`,
			)
			.run(normalizedAt, previousUserId, previousUserId);
		const cursorResult = db.prepare('DELETE FROM sync_cursor WHERE device_id = ?').run(deviceId);
		return {
			claimed: Number(claimedResult.changes),
			markedSynced: Number(markedResult.changes),
			cursorRowsDeleted: Number(cursorResult.changes),
		};
	});
}

export function getPullCursor(db: DatabaseSync, deviceId: string, userId?: string): number {
	const filter = userId === undefined ? '' : ' AND user_id = ?';
	const params = userId === undefined ? [deviceId] : [deviceId, userId];
	const rows = db
		.prepare(
			`SELECT last_pulled_change_id AS cursor FROM sync_cursor
			 WHERE device_id = ?${filter} ORDER BY last_pulled_change_id DESC, user_id LIMIT 1`,
		)
		.all(...params);
	return rows.length > 0 ? readNumber(rows[0], 'cursor') : 0;
}

export function setPullCursor(
	db: DatabaseSync,
	installationId: string,
	deviceId: string,
	changeId: number,
	updatedAt: string,
	overwrite = false,
): void {
	requireNonEmpty(installationId, 'installationId');
	requireNonEmpty(deviceId, 'deviceId');
	if (!Number.isInteger(changeId) || changeId < 0) {
		throw new AppError({ code: 'CONFIG_INVALID', message: 'changeId must be a non-negative integer.' });
	}
	const normalizedAt = requireTimestamp(updatedAt, 'updatedAt');
	withWriteTransaction(db, () => {
		if (overwrite) {
			db.prepare('DELETE FROM sync_cursor WHERE device_id = ?').run(deviceId);
			db.prepare(
				`INSERT INTO sync_cursor(user_id, device_id, last_pulled_change_id, updated_at)
				 VALUES (?, ?, ?, ?)
				 ON CONFLICT(user_id, device_id) DO UPDATE SET
				   last_pulled_change_id = excluded.last_pulled_change_id,
				   updated_at = excluded.updated_at`,
			).run(installationId, deviceId, changeId, normalizedAt);
			return;
		}
		db.prepare(
			`INSERT INTO sync_cursor(user_id, device_id, last_pulled_change_id, updated_at)
			 VALUES (?, ?, ?, ?)
			 ON CONFLICT(user_id, device_id) DO UPDATE SET
			   last_pulled_change_id = MAX(last_pulled_change_id, excluded.last_pulled_change_id),
			   updated_at = excluded.updated_at`,
		).run(installationId, deviceId, changeId, normalizedAt);
	});
}

export function clearCursor(db: DatabaseSync, deviceId: string): void {
	withWriteTransaction(db, () => {
		db.prepare('DELETE FROM sync_cursor WHERE device_id = ?').run(deviceId);
	});
}

export function setPushAt(db: DatabaseSync, installationId: string, deviceId: string, at: string): void {
	requireNonEmpty(installationId, 'installationId');
	requireNonEmpty(deviceId, 'deviceId');
	const normalizedAt = requireTimestamp(at, 'pushAt');
	withWriteTransaction(db, () => {
		db.prepare(
			`INSERT INTO sync_cursor(user_id, device_id, last_pulled_change_id, last_push_at, updated_at)
			 VALUES (?, ?, 0, ?, ?)
			 ON CONFLICT(user_id, device_id) DO UPDATE SET
			   last_push_at = excluded.last_push_at,
			   updated_at = excluded.updated_at`,
		).run(installationId, deviceId, normalizedAt, normalizedAt);
	});
}

export function getLastPushAt(db: DatabaseSync, deviceId: string): string | null {
	const rows = db
		.prepare(
			`SELECT last_push_at AS pushAt FROM sync_cursor
			 WHERE device_id = ? AND last_push_at IS NOT NULL ORDER BY updated_at DESC, user_id LIMIT 1`,
		)
		.all(deviceId);
	return rows.length > 0 ? readOptionalString(rows[0], 'pushAt') : null;
}

export function setLastSyncAt(db: DatabaseSync, installationId: string, deviceId: string, at: string): void {
	requireNonEmpty(installationId, 'installationId');
	requireNonEmpty(deviceId, 'deviceId');
	const normalizedAt = requireTimestamp(at, 'lastSyncAt');
	withWriteTransaction(db, () => {
		db.prepare(
			`INSERT INTO sync_cursor(user_id, device_id, last_pulled_change_id, last_sync_at, updated_at)
			 VALUES (?, ?, 0, ?, ?)
			 ON CONFLICT(user_id, device_id) DO UPDATE SET
			   last_sync_at = excluded.last_sync_at,
			   updated_at = excluded.updated_at`,
		).run(installationId, deviceId, normalizedAt, normalizedAt);
	});
}

export function getLastSyncAt(db: DatabaseSync, deviceId: string): string | null {
	const rows = db
		.prepare(
			`SELECT last_sync_at AS syncAt, last_push_at AS pushAt FROM sync_cursor
			 WHERE device_id = ? ORDER BY updated_at DESC, user_id LIMIT 1`,
		)
		.all(deviceId);
	if (rows.length === 0) {
		return null;
	}
	const syncAt = readOptionalString(rows[0], 'syncAt');
	return syncAt ?? readOptionalString(rows[0], 'pushAt');
}
