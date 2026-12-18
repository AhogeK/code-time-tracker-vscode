import * as assert from 'assert';
import { randomUUID } from 'crypto';
import { DatabaseSync } from 'node:sqlite';
import { openExistingDatabase } from '../storage/database';
import type { ImportSessionInput, OwnerScope, SessionCheckpointInput, SyncedSessionInput } from '../storage/models';
import {
	buildSessionFactsForStatsStatement,
	findBySessionUuid,
	findBySessionUuidForOwner,
	findBySessionUuids,
	getOrCreateInstallationId,
	getPullCursor,
	importSessions,
	insertSession,
	listByTimeRange,
	listDirty,
	listSessionFactsForStats,
	listSessionsForExport,
	markDeleted,
	markSynced,
	markSyncedIfUnchanged,
	saveSessionCheckpoint,
	setPullCursor,
	switchAccount,
	upsertSyncedSessions,
} from '../storage/repositories';
import { formatLocalDateTime } from '../storage/time';
import { createFixtureDatabase, withTempDatabase } from './fixtures';

const OWNER_A: OwnerScope = { kind: 'bound', userId: 'account-a' };
const OWNER_B: OwnerScope = { kind: 'bound', userId: 'account-b' };
const UNBOUND: OwnerScope = { kind: 'unbound' };

function at(hour: number, minute = 0, second = 0): string {
	return formatLocalDateTime(new Date(2026, 0, 1, hour, minute, second));
}

async function withDatabase(run: (db: DatabaseSync) => void): Promise<void> {
	await withTempDatabase(async (databasePath) => {
		createFixtureDatabase(databasePath);
		const db = openExistingDatabase(databasePath);
		try {
			run(db);
		} finally {
			if (db.isOpen) {
				db.close();
			}
		}
	});
}

function sessionInput(startTime: string, endTime: string) {
	return {
		projectName: 'demo',
		language: 'typescript',
		platform: 'darwin',
		ideName: 'VSCode',
		ideVersion: '1.151.0',
		startTime,
		endTime,
	};
}

function syncedInput(sessionUuid: string, startTime: string, endTime: string): SyncedSessionInput {
	return {
		sessionUuid,
		projectName: 'server-project',
		language: 'kotlin',
		platform: 'Windows',
		ideName: 'VSCode',
		ideVersion: '1.150.0',
		startTime,
		endTime,
		lastModified: at(12),
		syncedAt: at(12),
		syncVersion: 3,
	};
}

function ms(hour: number, minute = 0, second = 0): number {
	return new Date(2026, 0, 1, hour, minute, second).getTime();
}

function checkpointInput(sessionUuid: string, startTimeMs: number, endTimeMs: number): SessionCheckpointInput {
	return {
		sessionUuid,
		projectName: 'demo',
		language: 'typescript',
		platform: 'macOS',
		ideName: 'VSCode',
		ideVersion: '1.151.0',
		startTimeMs,
		endTimeMs,
	};
}

function importInput(sessionUuid: string, startTime = at(1), endTime = at(2)): ImportSessionInput {
	return {
		sessionUuid,
		userId: 'legacy-user',
		projectName: 'imported',
		language: 'java',
		platform: 'JetBrains',
		ideName: 'IntelliJ IDEA',
		ideVersion: '2026.1',
		startTime,
		endTime,
		lastModified: at(2),
	};
}

suite('Storage repositories', () => {
	test('should persist and reuse the installation id from app_user', async () => {
		await withDatabase((db) => {
			const first = getOrCreateInstallationId(db);
			assert.match(first, /^[0-9a-f-]{36}$/);
			assert.strictEqual(getOrCreateInstallationId(db), first);
			const stored = db.prepare('SELECT user_id FROM app_user').all();
			assert.strictEqual(stored.length, 1);
		});
	});

	test('should reuse a UUID-formatted legacy id and skip invalid legacy ids', async () => {
		await withDatabase((db) => {
			const legacy = '8f3f2c2e-9f0a-4f2a-9a0f-2f3f4c8d1e11';
			const insertLegacy = db.prepare(
				'INSERT INTO coding_sessions(session_uuid, user_id, project_name, language, platform, ide_name, start_time, end_time, last_modified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
			);
			insertLegacy.run('legacy-bad', 'not-a-uuid', 'demo', 'typescript', 'darwin', 'VSCode', at(1), at(2), at(2));
			insertLegacy.run('legacy-good', legacy, 'demo', 'typescript', 'darwin', 'VSCode', at(3), at(4), at(4));
			assert.strictEqual(getOrCreateInstallationId(db), legacy);
		});
	});

	test('should select the deterministic first app_user row when multiple exist', async () => {
		await withDatabase((db) => {
			db.prepare("INSERT INTO app_user(user_id, created_at) VALUES ('user-z', '2026-01-02T00:00:00')").run();
			db.prepare("INSERT INTO app_user(user_id, created_at) VALUES ('user-a', '2026-01-01T00:00:00')").run();
			assert.strictEqual(getOrCreateInstallationId(db), 'user-a');
		});
	});

	test('should reject degenerate and collapsed sub-second intervals before insert', async () => {
		await withDatabase((db) => {
			assert.throws(() => insertSession(db, sessionInput(at(1), at(1)), OWNER_A), /end time must be after start time/i);
			assert.throws(
				() => insertSession(db, sessionInput('2026-01-01T01:00:00.900', '2026-01-01T01:00:00.950'), OWNER_A),
				/end time must be after start time/i,
			);
		});
	});

	test('should insert a session with fresh uuid, owner and clean sync state', async () => {
		await withDatabase((db) => {
			const installationId = getOrCreateInstallationId(db);
			const first = insertSession(db, sessionInput(at(1), at(2)), OWNER_A);
			const second = insertSession(db, sessionInput(at(2), at(3)), OWNER_A);
			assert.notStrictEqual(first.sessionUuid, second.sessionUuid);
			assert.strictEqual(first.userId, installationId);
			assert.strictEqual(first.ownerUserId, 'account-a');
			assert.strictEqual(first.isSynced, false);
			assert.strictEqual(first.isDeleted, false);
			assert.strictEqual(first.syncVersion, 0);
			assert.strictEqual(first.startTime, at(1));
			assert.strictEqual(findBySessionUuid(db, first.sessionUuid)?.sessionUuid, first.sessionUuid);
		});
	});

	test('should leave owner null for unbound inserts', async () => {
		await withDatabase((db) => {
			const row = insertSession(db, sessionInput(at(1), at(2)), UNBOUND);
			assert.strictEqual(row.ownerUserId, null);
		});
	});

	test('should scope lookups by owner while keeping sync lookups unfiltered', async () => {
		await withDatabase((db) => {
			const row = insertSession(db, sessionInput(at(1), at(2)), OWNER_B);
			assert.strictEqual(findBySessionUuid(db, row.sessionUuid)?.ownerUserId, 'account-b');
			assert.strictEqual(findBySessionUuidForOwner(db, row.sessionUuid, OWNER_B)?.sessionUuid, row.sessionUuid);
			assert.strictEqual(findBySessionUuidForOwner(db, row.sessionUuid, OWNER_A), null);
			const batch = findBySessionUuids(db, [row.sessionUuid, 'missing-uuid']);
			assert.deepStrictEqual(
				batch.map((item) => item.sessionUuid),
				[row.sessionUuid],
			);
		});
	});

	test('should use two-sided overlap semantics at range boundaries', async () => {
		await withDatabase((db) => {
			insertSession(db, sessionInput(at(8), at(9)), OWNER_A);
			insertSession(db, sessionInput(at(9), at(10)), OWNER_A);
			insertSession(db, sessionInput(at(10), at(11)), OWNER_A);
			const spanning = insertSession(db, sessionInput(at(8, 30), at(12)), OWNER_A);
			const deleted = insertSession(db, sessionInput(at(9, 30), at(9, 45)), OWNER_A);
			markSynced(db, [deleted.sessionUuid], OWNER_A, at(12));
			markDeleted(db, deleted.sessionUuid, OWNER_A);

			const rows = listByTimeRange(db, at(9), at(10), OWNER_A);
			assert.deepStrictEqual(
				rows.map((row) => row.startTime).sort(),
				[at(8, 30), at(9)].sort(),
			);
			assert.ok(rows.some((row) => row.sessionUuid === spanning.sessionUuid));
			assert.strictEqual(listByTimeRange(db, at(10), at(10), OWNER_A).length, 0);
			assert.strictEqual(listByTimeRange(db, at(9, 30), at(9, 31), OWNER_A).length, 2);
			assert.strictEqual(listByTimeRange(db, at(20), at(21), OWNER_A).length, 0);
		});
	});

	test('should match minute-precision stored timestamps exactly in range queries', async () => {
		await withDatabase((db) => {
			db.prepare(
				`INSERT INTO coding_sessions(session_uuid, user_id, project_name, language, platform, ide_name, start_time, end_time, last_modified, is_deleted, is_synced) VALUES
				 ('minute-row', 'u1', 'demo', 'typescript', 'darwin', 'VSCode', '2026-01-01T10:30', '2026-01-01T11:00', '2026-01-01T11:00', 0, 1),
				 ('fraction-row', 'u1', 'demo', 'typescript', 'darwin', 'VSCode', '2026-01-01T10:30:00.500', '2026-01-01T10:45:00.250', '2026-01-01T10:45:00', 0, 1)`,
			).run();
			assert.strictEqual(listByTimeRange(db, '2026-01-01T10:00:00', '2026-01-01T10:30:00', UNBOUND).length, 0);
			assert.strictEqual(listByTimeRange(db, '2026-01-01T10:30:00', '2026-01-01T10:31:00', UNBOUND).length, 2);
			assert.strictEqual(listByTimeRange(db, '2026-01-01T11:00:00', '2026-01-01T12:00:00', UNBOUND).length, 0);
		});
	});

	test('should apply owner predicate including NULL rows when bound', async () => {
		await withDatabase((db) => {
			insertSession(db, sessionInput(at(1), at(2)), UNBOUND);
			insertSession(db, sessionInput(at(2), at(3)), OWNER_A);
			insertSession(db, sessionInput(at(3), at(4)), OWNER_B);

			const rows = listByTimeRange(db, at(0), at(5), OWNER_A);
			assert.deepStrictEqual(
				rows.map((row) => row.ownerUserId),
				[null, 'account-a'],
			);
			assert.strictEqual(listByTimeRange(db, at(0), at(5), UNBOUND).length, 3);
		});
	});

	test('should list only active dirty sessions with owner predicate', async () => {
		await withDatabase((db) => {
			const dirtyOwn = insertSession(db, sessionInput(at(1), at(2)), OWNER_A);
			const dirtyNull = insertSession(db, sessionInput(at(2), at(3)), UNBOUND);
			const other = insertSession(db, sessionInput(at(3), at(4)), OWNER_B);
			markSynced(db, [other.sessionUuid], OWNER_B, at(4));

			const rows = listDirty(db, OWNER_A);
			assert.deepStrictEqual(
				rows.map((row) => row.sessionUuid).sort(),
				[dirtyOwn.sessionUuid, dirtyNull.sessionUuid].sort(),
			);
			assert.strictEqual(listDirty(db, UNBOUND).length, 2);
		});
	});

	test('should stamp owner and synced_at and skip deleted or other-owner rows', async () => {
		await withDatabase((db) => {
			const own = insertSession(db, sessionInput(at(1), at(2)), OWNER_A);
			const other = insertSession(db, sessionInput(at(2), at(3)), OWNER_B);
			const deleted = insertSession(db, sessionInput(at(3), at(4)), OWNER_A);
			markSynced(db, [deleted.sessionUuid], OWNER_A, at(4));
			markDeleted(db, deleted.sessionUuid, OWNER_A);

			const count = markSynced(db, [own.sessionUuid, other.sessionUuid, deleted.sessionUuid], OWNER_A, at(5));
			assert.strictEqual(count, 1);
			const updated = findBySessionUuid(db, own.sessionUuid);
			assert.strictEqual(updated?.isSynced, true);
			assert.strictEqual(updated?.ownerUserId, 'account-a');
			assert.strictEqual(updated?.syncedAt, at(5));
			assert.strictEqual(findBySessionUuid(db, other.sessionUuid)?.isSynced, false);
		});
	});

	test('should soft-delete only clean rows and retain dirty or other-owner rows', async () => {
		await withDatabase((db) => {
			const clean = insertSession(db, sessionInput(at(1), at(2)), OWNER_A);
			markSynced(db, [clean.sessionUuid], OWNER_A, at(3));
			const dirty = insertSession(db, sessionInput(at(2), at(3)), OWNER_A);
			const otherOwnerClean = insertSession(db, sessionInput(at(3), at(4)), OWNER_B);
			markSynced(db, [otherOwnerClean.sessionUuid], OWNER_B, at(4));

			assert.strictEqual(markDeleted(db, clean.sessionUuid, OWNER_A), true);
			assert.strictEqual(markDeleted(db, clean.sessionUuid, OWNER_A), false);
			assert.strictEqual(markDeleted(db, dirty.sessionUuid, OWNER_A), false);
			assert.strictEqual(markDeleted(db, otherOwnerClean.sessionUuid, OWNER_A), false);
			assert.strictEqual(findBySessionUuid(db, clean.sessionUuid)?.isDeleted, true);
			assert.strictEqual(findBySessionUuid(db, dirty.sessionUuid)?.isDeleted, false);
			assert.strictEqual(listByTimeRange(db, at(0), at(5), OWNER_A).length, 1);
		});
	});

	test('should upsert synced sessions only over clean matching-owner rows and preserve origin fields', async () => {
		await withDatabase((db) => {
			const dirtyLocal = insertSession(db, sessionInput(at(1), at(2)), OWNER_A);
			const skippedDirty = upsertSyncedSessions(db, [syncedInput(dirtyLocal.sessionUuid, at(1), at(2))], 'account-a');
			assert.deepStrictEqual(skippedDirty, { applied: 0, skipped: 1 });
			assert.strictEqual(findBySessionUuid(db, dirtyLocal.sessionUuid)?.projectName, 'demo');

			const cleanLocal = insertSession(db, sessionInput(at(3), at(4)), OWNER_B);
			markSynced(db, [cleanLocal.sessionUuid], OWNER_B, at(4));
			const skippedOtherOwner = upsertSyncedSessions(
				db,
				[syncedInput(cleanLocal.sessionUuid, at(3), at(4))],
				'account-a',
			);
			assert.deepStrictEqual(skippedOtherOwner, { applied: 0, skipped: 1 });
			assert.strictEqual(findBySessionUuid(db, cleanLocal.sessionUuid)?.projectName, 'demo');

			const applied = upsertSyncedSessions(db, [syncedInput(cleanLocal.sessionUuid, at(3), at(4, 30))], 'account-b');
			assert.deepStrictEqual(applied, { applied: 1, skipped: 0 });
			const updated = findBySessionUuid(db, cleanLocal.sessionUuid);
			assert.strictEqual(updated?.projectName, 'server-project');
			assert.strictEqual(updated?.language, 'kotlin');
			assert.strictEqual(updated?.syncVersion, 3);
			assert.strictEqual(updated?.ownerUserId, 'account-b');
			assert.strictEqual(updated?.isSynced, true);
			assert.strictEqual(updated?.platform, 'darwin');
			assert.strictEqual(updated?.ideName, 'VSCode');

			const created = upsertSyncedSessions(db, [syncedInput('new-server-uuid', at(5), at(6))], 'account-b');
			assert.deepStrictEqual(created, { applied: 1, skipped: 0 });
			const createdRow = findBySessionUuid(db, 'new-server-uuid');
			assert.strictEqual(createdRow?.isSynced, true);
			assert.strictEqual(createdRow?.ownerUserId, 'account-b');
			assert.notStrictEqual(createdRow?.userId, '');
			assert.strictEqual(createdRow?.platform, 'Windows');
			assert.strictEqual(createdRow?.ideName, 'VSCode');
			assert.strictEqual(createdRow?.ideVersion, '1.150.0');
		});
	});

	test('should import sessions with INSERT OR IGNORE semantics and dirty state', async () => {
		await withDatabase((db) => {
			const first = importSessions(db, [importInput('import-1'), importInput('import-2')], OWNER_A);
			assert.deepStrictEqual(first, { inserted: 2, skipped: 0 });
			const again = importSessions(db, [importInput('import-1'), importInput('import-3')], OWNER_B);
			assert.deepStrictEqual(again, { inserted: 1, skipped: 1 });

			const original = findBySessionUuid(db, 'import-1');
			assert.strictEqual(original?.projectName, 'imported');
			assert.strictEqual(original?.ownerUserId, 'account-a');
			assert.strictEqual(original?.isSynced, false);
			assert.strictEqual(original?.ideVersion, '2026.1');
			assert.strictEqual(findBySessionUuid(db, 'import-3')?.ownerUserId, 'account-b');
		});
	});

	test('should clear dirty state and cursor atomically during account switch', async () => {
		await withDatabase((db) => {
			const dirtyA = insertSession(db, sessionInput(at(1), at(2)), OWNER_A);
			const deletedDirtyA = insertSession(db, sessionInput(at(2), at(3)), OWNER_A);
			const cleanA = insertSession(db, sessionInput(at(3), at(4)), OWNER_A);
			markSynced(db, [cleanA.sessionUuid], OWNER_A, at(4));
			markDeleted(db, deletedDirtyA.sessionUuid, OWNER_A);
			// Reopen dirty state for the soft-deleted row to verify switch includes it.
			db.prepare('UPDATE coding_sessions SET is_synced = 0 WHERE session_uuid = ?').run(deletedDirtyA.sessionUuid);
			db.prepare("INSERT INTO sync_cursor(user_id, device_id, last_pulled_change_id, updated_at) VALUES ('account-a', 'device-1', 9, '2026-01-01T05:00:00')").run();

			const result = switchAccount(db, 'account-a', 'installation-1', 'device-1', at(6));
			assert.strictEqual(result.cursorRowsDeleted, 1);
			assert.strictEqual(findBySessionUuid(db, dirtyA.sessionUuid)?.isSynced, true);
			assert.strictEqual(findBySessionUuid(db, dirtyA.sessionUuid)?.ownerUserId, 'account-a');
			assert.strictEqual(findBySessionUuid(db, deletedDirtyA.sessionUuid)?.isSynced, true);
			assert.strictEqual(findBySessionUuid(db, deletedDirtyA.sessionUuid)?.ownerUserId, 'account-a');
			assert.strictEqual(listDirty(db, OWNER_B).length, 0);
		});
	});

	test('should roll back switchAccount when cursor deletion fails', async () => {
		await withDatabase((db) => {
			const dirtyNull = insertSession(db, sessionInput(at(1), at(2)), UNBOUND);
			db.prepare("INSERT INTO sync_cursor(user_id, device_id, last_pulled_change_id, updated_at) VALUES ('old', 'device-1', 9, '2026-01-01T05:00:00')").run();
			db.exec(`CREATE TRIGGER block_cursor_delete BEFORE DELETE ON sync_cursor
				BEGIN SELECT RAISE(ABORT, 'cursor delete blocked'); END;`);

			assert.throws(() => switchAccount(db, 'account-a', 'installation-1', 'device-1', at(6)), /cursor delete blocked/);
			assert.strictEqual(findBySessionUuid(db, dirtyNull.sessionUuid)?.ownerUserId, null);
			assert.strictEqual(findBySessionUuid(db, dirtyNull.sessionUuid)?.isSynced, false);
			assert.strictEqual(db.prepare("SELECT count(*) AS n FROM sync_cursor WHERE device_id = 'device-1'").get()?.n, 1);
		});
	});

	test('should skip invalid synced records without failing the batch', async () => {
		await withDatabase((db) => {
			const dirty = insertSession(db, sessionInput(at(1), at(2)), OWNER_A);
			const invalid = syncedInput(randomUUID(), at(5), at(5));
			const valid = syncedInput(randomUUID(), at(6), at(7));
			const result = upsertSyncedSessions(db, [valid, invalid, syncedInput(dirty.sessionUuid, at(1), at(2))], 'account-a');
			assert.deepStrictEqual(result, { applied: 1, skipped: 2 });
			assert.strictEqual(findBySessionUuid(db, invalid.sessionUuid), null);
		});
	});

	test('should reject an invalid import batch without inserting any row', async () => {
		await withDatabase((db) => {
			const good = importInput(randomUUID());
			const bad = importInput(randomUUID(), at(2), at(2));
			assert.throws(() => importSessions(db, [good, bad], OWNER_A), /end time must be after start time/i);
			assert.strictEqual(findBySessionUuid(db, good.sessionUuid), null);
			assert.strictEqual(listSessionsForExport(db).length, 0);
		});
	});

	test('should compare microsecond plugin timestamps exactly at seconds boundaries', async () => {
		await withDatabase((db) => {
			db.prepare(
				`INSERT INTO coding_sessions(session_uuid, user_id, project_name, language, platform, ide_name, start_time, end_time, last_modified, is_deleted, is_synced) VALUES
				 ('micro-row', 'u1', 'demo', 'typescript', 'darwin', 'VSCode', '2026-01-01T10:30:00.000001', '2026-01-01T10:30:01.000001', '2026-01-01T10:30:01', 0, 1)`,
			).run();
			assert.strictEqual(listByTimeRange(db, '2026-01-01T10:30:00', '2026-01-01T10:30:01', UNBOUND).length, 1);
			assert.strictEqual(listByTimeRange(db, '2026-01-01T09:00:00', '2026-01-01T10:30:00', UNBOUND).length, 0);
			assert.strictEqual(listByTimeRange(db, '2026-01-01T10:30:01', '2026-01-01T10:30:02', UNBOUND).length, 0);
		});
	});

	test('should insert a checkpoint row owned by the given scope', async () => {
		await withDatabase((db) => {
			const sessionUuid = randomUUID();
			const created = saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 30)), OWNER_A);
			assert.strictEqual(created.sessionUuid, sessionUuid);
			assert.strictEqual(created.ownerUserId, 'account-a');
			assert.strictEqual(created.isSynced, false);
			assert.strictEqual(created.syncedAt, null);
			assert.strictEqual(created.syncVersion, 0);
			assert.strictEqual(created.startTime, at(9));
			assert.strictEqual(created.endTime, at(9, 0, 30));
			assert.strictEqual(created.projectName, 'demo');
			assert.strictEqual(created.language, 'typescript');
			assert.strictEqual(created.platform, 'macOS');
			assert.strictEqual(created.ideName, 'VSCode');
			const rows = db.prepare('SELECT count(*) AS n FROM coding_sessions').get();
			assert.strictEqual(rows?.['n'], 1);
		});
	});

	test('should extend the same checkpoint row and bump the client version once', async () => {
		await withDatabase((db) => {
			const sessionUuid = randomUUID();
			saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 30)), OWNER_A);
			const updated = saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 45)), OWNER_A);
			assert.strictEqual(updated.endTime, at(9, 0, 45));
			assert.strictEqual(updated.startTime, at(9));
			assert.strictEqual(updated.syncVersion, 1);
			assert.strictEqual(updated.isSynced, false);
			const rows = db.prepare('SELECT count(*) AS n FROM coding_sessions').get();
			assert.strictEqual(rows?.['n'], 1);
		});
	});

	test('should keep the client version when a checkpoint changes nothing', async () => {
		await withDatabase((db) => {
			const sessionUuid = randomUUID();
			saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 30)), OWNER_A);
			const unchanged = saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 30)), OWNER_A);
			assert.strictEqual(unchanged.syncVersion, 0);
			assert.strictEqual(unchanged.endTime, at(9, 0, 30));
		});
	});

	test('should never move the end time backwards', async () => {
		await withDatabase((db) => {
			const sessionUuid = randomUUID();
			saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 30)), OWNER_A);
			const regressed = saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 10)), OWNER_A);
			assert.strictEqual(regressed.endTime, at(9, 0, 30));
			assert.strictEqual(regressed.syncVersion, 0);
		});
	});

	test('should clear the synced marker when a synced row is checkpointed again', async () => {
		await withDatabase((db) => {
			const sessionUuid = randomUUID();
			saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 30)), OWNER_A);
			markSynced(db, [sessionUuid], OWNER_A, at(10));
			const resynced = saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 45)), OWNER_A);
			assert.strictEqual(resynced.isSynced, false);
			assert.strictEqual(resynced.syncedAt, null);
			assert.strictEqual(resynced.syncVersion, 1);
		});
	});

	test('should refuse checkpoint writes on rows owned by another account', async () => {
		await withDatabase((db) => {
			const sessionUuid = randomUUID();
			saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 30)), OWNER_A);
			assert.throws(
				() => saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 45)), OWNER_B),
				(error: unknown) => error instanceof Error && /another account/i.test(error.message),
			);
			assert.throws(
				() => saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 45)), UNBOUND),
				(error: unknown) => error instanceof Error && /another account/i.test(error.message),
			);
		});
	});

	test('should claim an unowned row for a bound scope and reject a foreign installation', async () => {
		await withDatabase((db) => {
			const sessionUuid = randomUUID();
			saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 30)), UNBOUND);
			const claimed = saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 45)), OWNER_A);
			assert.strictEqual(claimed.ownerUserId, 'account-a');
			assert.strictEqual(claimed.syncVersion, 1);
		});
	});

	test('should refuse checkpoint writes on a row with a foreign installation id', async () => {
		await withDatabase((db) => {
			const sessionUuid = randomUUID();
			importSessions(
				db,
				[
					{
						sessionUuid,
						userId: 'legacy-installation',
						projectName: 'imported',
						language: 'java',
						platform: 'JetBrains',
						ideName: 'IntelliJ IDEA',
						startTime: at(1),
						endTime: at(2),
						lastModified: at(2),
					},
				],
				UNBOUND,
			);
			assert.throws(
				() => saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 30)), UNBOUND),
				(error: unknown) => error instanceof Error && /different installation id/i.test(error.message),
			);
		});
	});

	test('should claim an unowned row even when the checkpoint changes nothing', async () => {
		await withDatabase((db) => {
			const sessionUuid = randomUUID();
			saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 30)), UNBOUND);
			const claimed = saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 30)), OWNER_A);
			assert.strictEqual(claimed.ownerUserId, 'account-a');
			assert.strictEqual(claimed.syncVersion, 0);
		});
	});

	test('should refuse checkpoint writes on a deleted row', async () => {
		await withDatabase((db) => {
			const sessionUuid = randomUUID();
			saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 30)), OWNER_A);
			markSynced(db, [sessionUuid], OWNER_A, at(10));
			markDeleted(db, sessionUuid, OWNER_A);
			assert.throws(
				() => saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 45)), OWNER_A),
				(error: unknown) => error instanceof Error && /deleted/i.test(error.message),
			);
		});
	});

	test('should reject degenerate checkpoint intervals', async () => {
		await withDatabase((db) => {
			assert.throws(
				() => saveSessionCheckpoint(db, checkpointInput(randomUUID(), ms(9), ms(9)), OWNER_A),
				/end time must be after start time/i,
			);
		});
	});

	test('should normalize an uppercase session uuid to the same row', async () => {
		await withDatabase((db) => {
			const sessionUuid = randomUUID();
			saveSessionCheckpoint(db, checkpointInput(sessionUuid, ms(9), ms(9, 0, 30)), OWNER_A);
			saveSessionCheckpoint(db, checkpointInput(sessionUuid.toUpperCase(), ms(9), ms(9, 0, 45)), OWNER_A);
			const rows = db.prepare('SELECT count(*) AS n FROM coding_sessions').get();
			assert.strictEqual(rows?.['n'], 1);
			const stored = findBySessionUuid(db, sessionUuid);
			assert.strictEqual(stored?.endTime, at(9, 0, 45));
		});
	});

	test('should list compact session facts filtered by owner and active rows', async () => {
		await withDatabase((db) => {
			const own = insertSession(db, sessionInput(at(1), at(2)), OWNER_A);
			const unowned = insertSession(db, sessionInput(at(2), at(3)), UNBOUND);
			const other = insertSession(db, sessionInput(at(3), at(4)), OWNER_B);
			const deleted = insertSession(db, sessionInput(at(4), at(5)), OWNER_A);
			markSynced(db, [deleted.sessionUuid], OWNER_A, at(5));
			markDeleted(db, deleted.sessionUuid, OWNER_A);

			const factsA = listSessionFactsForStats(db, OWNER_A);
			assert.deepStrictEqual(
				factsA.map((fact) => fact.sessionUuid).sort(),
				[own.sessionUuid, unowned.sessionUuid].sort(),
			);
			assert.deepStrictEqual(
				factsA.find((fact) => fact.sessionUuid === own.sessionUuid),
				{
					sessionUuid: own.sessionUuid,
					startTime: at(1),
					endTime: at(2),
					projectName: 'demo',
					language: 'typescript',
				},
			);

			const factsB = listSessionFactsForStats(db, OWNER_B);
			assert.deepStrictEqual(
				factsB.map((fact) => fact.sessionUuid).sort(),
				[unowned.sessionUuid, other.sessionUuid].sort(),
			);
			const factsAll = listSessionFactsForStats(db, UNBOUND);
			assert.strictEqual(factsAll.length, 3);
		});
	});

	test('should filter compact facts by exact project name with bound SQL parameters', async () => {
		await withDatabase((db) => {
			const alpha = insertSession(db, { ...sessionInput(at(1), at(2)), projectName: 'alpha' }, OWNER_A);
			const literal = insertSession(
				db,
				{ ...sessionInput(at(2), at(3)), projectName: "x' OR 1=1 --" },
				OWNER_A,
			);
			const wildcard = insertSession(
				db,
				{ ...sessionInput(at(3), at(4)), projectName: '50%_done' },
				OWNER_A,
			);
			const otherOwner = insertSession(
				db,
				{ ...sessionInput(at(4), at(5)), projectName: 'beta' },
				OWNER_B,
			);

			assert.deepStrictEqual(
				listSessionFactsForStats(db, OWNER_A, 'alpha').map((fact) => fact.sessionUuid),
				[alpha.sessionUuid],
			);
			assert.deepStrictEqual(
				listSessionFactsForStats(db, OWNER_A, "x' OR 1=1 --").map((fact) => fact.sessionUuid),
				[literal.sessionUuid],
			);
			assert.deepStrictEqual(
				listSessionFactsForStats(db, OWNER_A, '50%_done').map((fact) => fact.sessionUuid),
				[wildcard.sessionUuid],
			);
			assert.deepStrictEqual(listSessionFactsForStats(db, OWNER_A, '%'), []);
			assert.deepStrictEqual(listSessionFactsForStats(db, OWNER_A, '_'), []);
			assert.deepStrictEqual(listSessionFactsForStats(db, OWNER_A, 'beta'), []);
			assert.deepStrictEqual(
				listSessionFactsForStats(db, UNBOUND, 'beta').map((fact) => fact.sessionUuid),
				[otherOwner.sessionUuid],
			);
			assert.deepStrictEqual(buildSessionFactsForStatsStatement(OWNER_A, 'alpha').params, [
				'account-a',
				'alpha',
			]);
			assert.deepStrictEqual(buildSessionFactsForStatsStatement(UNBOUND, 'alpha').params, ['alpha']);
		});
	});

	test('should list unfiltered active sessions for export with optional overlap range', async () => {
		await withDatabase((db) => {
			insertSession(db, sessionInput(at(1), at(2)), OWNER_A);
			insertSession(db, sessionInput(at(2), at(3)), OWNER_B);
			const deleted = insertSession(db, sessionInput(at(3), at(4)), OWNER_A);
			markSynced(db, [deleted.sessionUuid], OWNER_A, at(4));
			markDeleted(db, deleted.sessionUuid, OWNER_A);

			assert.strictEqual(listSessionsForExport(db).length, 2);
			assert.strictEqual(listSessionsForExport(db, at(2), at(3)).length, 1);
			assert.strictEqual(listSessionsForExport(db, at(4), at(5)).length, 0);
		});
	});

	test('should update ide fields on synced upsert while preserving origin fields', async () => {
		await withDatabase((db) => {
			const cleanLocal = insertSession(db, sessionInput(at(3), at(4)), OWNER_B);
			markSynced(db, [cleanLocal.sessionUuid], OWNER_B, at(4));
			const before = findBySessionUuid(db, cleanLocal.sessionUuid);
			const result = upsertSyncedSessions(
				db,
				[
					{
						...syncedInput(cleanLocal.sessionUuid, at(3), at(4, 30)),
						projectName: 'renamed',
						ideName: 'IntelliJ IDEA',
						ideVersion: '2026.2',
					},
				],
				'account-b',
			);
			assert.deepStrictEqual(result, { applied: 1, skipped: 0 });
			const after = findBySessionUuid(db, cleanLocal.sessionUuid);
			assert.strictEqual(after?.projectName, 'renamed');
			assert.strictEqual(after?.ideName, 'IntelliJ IDEA');
			assert.strictEqual(after?.ideVersion, '2026.2');
			assert.strictEqual(after?.platform, before?.platform);
			assert.strictEqual(after?.userId, before?.userId);
			assert.strictEqual(after?.ownerUserId, 'account-b');
		});
	});

	test('should mark only unchanged clean rows owned by the scope', async () => {
		await withDatabase((db) => {
			const own = insertSession(db, sessionInput(at(1), at(2)), OWNER_A);
			const other = insertSession(db, sessionInput(at(2), at(3)), OWNER_B);
			const unowned = insertSession(db, sessionInput(at(3), at(4)), UNBOUND);
			const deleted = insertSession(db, sessionInput(at(4), at(5)), OWNER_A);
			markSynced(db, [deleted.sessionUuid], OWNER_A, at(5));
			markDeleted(db, deleted.sessionUuid, OWNER_A);

			assert.strictEqual(
				markSyncedIfUnchanged(
					db,
					[{ sessionUuid: own.sessionUuid, syncVersion: 5, lastModified: own.lastModified }],
					OWNER_A,
					at(6),
				),
				0,
			);
			assert.strictEqual(findBySessionUuid(db, own.sessionUuid)?.isSynced, false);
			assert.strictEqual(
				markSyncedIfUnchanged(
					db,
					[{ sessionUuid: own.sessionUuid, syncVersion: own.syncVersion, lastModified: at(1) }],
					OWNER_A,
					at(6),
				),
				0,
			);
			assert.strictEqual(
				markSyncedIfUnchanged(
					db,
					[{ sessionUuid: own.sessionUuid, syncVersion: own.syncVersion, lastModified: own.lastModified }],
					OWNER_A,
					'2026-01-01T10:00:00.900',
				),
				1,
			);
			const marked = findBySessionUuid(db, own.sessionUuid);
			assert.strictEqual(marked?.isSynced, true);
			assert.strictEqual(marked?.syncedAt, '2026-01-01T10:00:00');
			assert.strictEqual(marked?.ownerUserId, 'account-a');

			assert.strictEqual(
				markSyncedIfUnchanged(
					db,
					[{ sessionUuid: other.sessionUuid, syncVersion: other.syncVersion, lastModified: other.lastModified }],
					OWNER_A,
					at(7),
				),
				0,
			);
			assert.strictEqual(findBySessionUuid(db, other.sessionUuid)?.isSynced, false);
			assert.strictEqual(
				markSyncedIfUnchanged(
					db,
					[{ sessionUuid: unowned.sessionUuid, syncVersion: unowned.syncVersion, lastModified: unowned.lastModified }],
					OWNER_A,
					at(7),
				),
				1,
			);
			assert.strictEqual(findBySessionUuid(db, unowned.sessionUuid)?.ownerUserId, 'account-a');
			assert.strictEqual(
				markSyncedIfUnchanged(
					db,
					[{ sessionUuid: deleted.sessionUuid, syncVersion: 0, lastModified: deleted.lastModified }],
					OWNER_A,
					at(8),
				),
				0,
			);

			const secondDirty = insertSession(db, sessionInput(at(5), at(6)), OWNER_A);
			const mixed = markSyncedIfUnchanged(
				db,
				[
					{ sessionUuid: secondDirty.sessionUuid, syncVersion: 0, lastModified: secondDirty.lastModified },
					{ sessionUuid: other.sessionUuid, syncVersion: other.syncVersion, lastModified: other.lastModified },
				],
				OWNER_A,
				at(8),
			);
			assert.strictEqual(mixed, 1);
			assert.strictEqual(findBySessionUuid(db, secondDirty.sessionUuid)?.isSynced, true);
			assert.strictEqual(markSyncedIfUnchanged(db, [], OWNER_A, at(8)), 0);
			assert.throws(() => markSyncedIfUnchanged(db, [], OWNER_A, 'bad'), /Invalid syncedAt timestamp/);
		});
	});

	test('should filter pull cursors by optional user id and overwrite all device rows', async () => {
		await withDatabase((db) => {
			const userA = '8f3f2c2e-9f0a-4f2a-9a0f-2f3f4c8d1e11';
			const userB = '4a4f5c1d-2b3e-4d5f-8a6b-7c8d9e0f1a2b';
			const userC = '9b9c8d7e-6f5a-4b4c-8d3e-2f1a0b9c8d7e';
			const device = '11111111-1111-4111-8111-111111111111';
			setPullCursor(db, userA, device, 7, at(10));
			setPullCursor(db, userB, device, 3, at(10));
			assert.strictEqual(getPullCursor(db, device), 7);
			assert.strictEqual(getPullCursor(db, device, userA), 7);
			assert.strictEqual(getPullCursor(db, device, userB), 3);
			assert.strictEqual(getPullCursor(db, device, userC), 0);

			setPullCursor(db, userB, device, 2, at(11), true);
			assert.strictEqual(getPullCursor(db, device), 2);
			assert.strictEqual(getPullCursor(db, device, userA), 0);
			assert.strictEqual(getPullCursor(db, device, userB), 2);
		});
	});
});
