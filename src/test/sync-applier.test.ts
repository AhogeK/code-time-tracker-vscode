import * as assert from 'assert';
import { randomUUID } from 'crypto';
import { DatabaseSync } from 'node:sqlite';
import { openExistingDatabase } from '../storage/database';
import type {
	BoundOwnerScope,
	CodingSessionRecord,
	NewSessionInput,
	SyncedSessionInput,
} from '../storage/models';
import {
	findBySessionUuids,
	insertSession,
	markDeleted,
	markSynced,
	upsertSyncedSessions,
} from '../storage/repositories';
import { formatLocalDateTime } from '../storage/time';
import {
	applyPullChanges,
	type PullApplyContext,
	type PullApplyStorage,
} from '../sync/applier';
import { localDateTimeToInstant } from '../sync/mapper';
import type { SyncChange } from '../sync/types';
import { createFixtureDatabase, withTempDatabase } from './fixtures';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_OWNER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OWNER_SCOPE: BoundOwnerScope = { kind: 'bound', userId: OWNER };
const OTHER_SCOPE: BoundOwnerScope = { kind: 'bound', userId: OTHER_OWNER };
const NOW = new Date(2026, 0, 2, 12, 0, 0);
const NOW_LOCAL = formatLocalDateTime(NOW);

function context(ownerUserId = OWNER): PullApplyContext {
	return {
		ownerUserId,
		platform: 'macOS',
		ideName: 'VSCode',
		ideVersion: '1.151.0',
		now: () => NOW,
	};
}

function at(hour: number, minute = 0): string {
	return formatLocalDateTime(new Date(2026, 0, 1, hour, minute, 0));
}

function localRecord(
	sessionUuid: string,
	overrides: Partial<CodingSessionRecord> = {},
): CodingSessionRecord {
	return {
		sessionUuid,
		userId: 'legacy-installation',
		projectName: 'demo',
		language: 'typescript',
		platform: 'linux',
		ideName: 'OldIDE',
		ideVersion: '0.1',
		startTime: at(8),
		endTime: at(8, 30),
		lastModified: at(8, 31),
		isDeleted: false,
		isSynced: true,
		syncedAt: at(8, 32),
		syncVersion: 1,
		ownerUserId: OWNER,
		...overrides,
	};
}

function change(overrides: Partial<SyncChange> = {}): SyncChange {
	return {
		changeId: 1,
		sessionId: '33333333-3333-4333-8333-333333333333',
		op: 'UPSERT',
		serverVersion: 1,
		clientVersion: 2,
		deleted: false,
		...overrides,
	};
}

function upsertChange(
	sessionUuid: string,
	overrides: Partial<SyncChange> = {},
): SyncChange {
	return change({
		sessionUuid,
		projectName: 'remote-project',
		language: 'kotlin',
		startTime: localDateTimeToInstant(at(10)),
		endTime: localDateTimeToInstant(at(10, 30)),
		clientModifiedAt: localDateTimeToInstant(at(10, 31)),
		...overrides,
	});
}

class FakeStorage implements PullApplyStorage {
	readonly rows = new Map<string, CodingSessionRecord>();
	readonly fetchCalls: string[][] = [];
	readonly upserts: Array<{ records: SyncedSessionInput[]; ownerUserId: string }> = [];
	readonly deletes: Array<{ sessionUuid: string; owner: BoundOwnerScope }> = [];
	readonly events: string[] = [];
	markDeletedResult: boolean | ((sessionUuid: string) => boolean) = true;

	async findBySessionUuids(sessionUuids: readonly string[]): Promise<readonly CodingSessionRecord[]> {
		this.fetchCalls.push([...sessionUuids]);
		const rows: CodingSessionRecord[] = [];
		for (const uuid of sessionUuids) {
			const row = this.rows.get(uuid);
			if (row !== undefined) {
				rows.push(row);
			}
		}
		return rows;
	}

	async upsertSyncedSessions(
		records: readonly SyncedSessionInput[],
		ownerUserId: string,
	): Promise<{ readonly applied: number; readonly skipped: number }> {
		this.events.push('upsert');
		this.upserts.push({ records: [...records], ownerUserId });
		return { applied: records.length, skipped: 0 };
	}

	async markDeleted(sessionUuid: string, owner: BoundOwnerScope): Promise<boolean> {
		this.events.push('delete');
		this.deletes.push({ sessionUuid, owner });
		if (typeof this.markDeletedResult === 'function') {
			return this.markDeletedResult(sessionUuid);
		}
		return this.markDeletedResult;
	}
}

function repoStorage(db: DatabaseSync): PullApplyStorage {
	return {
		findBySessionUuids: async (sessionUuids) => findBySessionUuids(db, sessionUuids),
		upsertSyncedSessions: async (records, ownerUserId) =>
			upsertSyncedSessions(db, records, ownerUserId),
		markDeleted: async (sessionUuid, owner) => markDeleted(db, sessionUuid, owner),
	};
}

function sessionInput(startTime: string, endTime: string): NewSessionInput {
	return {
		projectName: 'demo',
		language: 'typescript',
		platform: 'darwin',
		ideName: 'VSCode',
		ideVersion: '1.100.0',
		startTime,
		endTime,
	};
}

async function withDatabase(run: (db: DatabaseSync) => Promise<void>): Promise<void> {
	await withTempDatabase(async (databasePath) => {
		createFixtureDatabase(databasePath);
		const db = openExistingDatabase(databasePath);
		try {
			await run(db);
		} finally {
			if (db.isOpen) {
				db.close();
			}
		}
	});
}

suite('Sync pull applier', () => {
	test('should return zero counts for an empty page without touching storage', async () => {
		const storage = new FakeStorage();
		const result = await applyPullChanges(storage, [], context());
		assert.deepStrictEqual(result, { applied: 0, skipped: 0, dirtySkippedChangeIds: [] });
		assert.strictEqual(storage.fetchCalls.length, 0);
		assert.strictEqual(storage.upserts.length, 0);
		assert.strictEqual(storage.deletes.length, 0);
	});

	test('should prefetch and upsert in chunks of at most 500 rows', async () => {
		const storage = new FakeStorage();
		const changes: SyncChange[] = [];
		for (let index = 0; index < 501; index += 1) {
			changes.push(upsertChange(randomUUID(), { changeId: index + 1 }));
		}
		const result = await applyPullChanges(storage, changes, context());
		assert.deepStrictEqual(result, { applied: 501, skipped: 0, dirtySkippedChangeIds: [] });
		assert.deepStrictEqual(
			storage.fetchCalls.map((call) => call.length),
			[500, 1],
		);
		assert.deepStrictEqual(
			storage.upserts.map((call) => call.records.length),
			[500, 1],
		);
		assert.ok(storage.upserts.every((call) => call.ownerUserId === OWNER));
		const first = storage.upserts[0].records[0];
		assert.strictEqual(first.platform, 'macOS');
		assert.strictEqual(first.ideName, 'VSCode');
		assert.strictEqual(first.ideVersion, '1.151.0');
		assert.strictEqual(first.syncedAt, NOW_LOCAL);
		assert.strictEqual(first.sessionUuid, changes[0].sessionUuid);
		assert.strictEqual(storage.upserts[1].records[0].sessionUuid, changes[500].sessionUuid);
	});

	test('should flush pending upserts before a delete and update a clean row with fallbacks', async () => {
		const storage = new FakeStorage();
		const sessionUuid = randomUUID();
		storage.rows.set(sessionUuid, localRecord(sessionUuid));
		const changes: SyncChange[] = [
			upsertChange(sessionUuid, {
				changeId: 1,
				projectName: 'updated-project',
				language: 'java',
				clientVersion: 5,
				ideName: undefined,
				ideVersion: '2.0',
			}),
			change({ changeId: 2, sessionUuid, op: 'DELETE', deleted: true, clientVersion: 5 }),
		];
		const result = await applyPullChanges(storage, changes, context());
		assert.deepStrictEqual(result, { applied: 2, skipped: 0, dirtySkippedChangeIds: [] });
		assert.deepStrictEqual(storage.events, ['upsert', 'delete']);
		assert.strictEqual(storage.upserts.length, 1);
		const updated = storage.upserts[0].records[0];
		assert.strictEqual(updated.projectName, 'updated-project');
		assert.strictEqual(updated.language, 'java');
		assert.strictEqual(updated.platform, 'linux');
		assert.strictEqual(updated.ideName, 'OldIDE');
		assert.strictEqual(updated.ideVersion, '2.0');
		assert.strictEqual(updated.startTime, at(10));
		assert.strictEqual(updated.endTime, at(10, 30));
		assert.strictEqual(updated.lastModified, at(10, 31));
		assert.strictEqual(updated.syncedAt, NOW_LOCAL);
		assert.strictEqual(updated.syncVersion, 5);
		assert.deepStrictEqual(storage.deletes, [
			{ sessionUuid, owner: { kind: 'bound', userId: OWNER } },
		]);
	});

	test('should skip dirty and foreign rows and report only pushable dirty skips', async () => {
		const storage = new FakeStorage();
		const dirtyPushable = randomUUID();
		const dirtyInvalid = randomUUID();
		const dirtyDelete = randomUUID();
		const foreign = randomUUID();
		const absent = randomUUID();
		storage.rows.set(dirtyPushable, localRecord(dirtyPushable, { isSynced: false, ownerUserId: OWNER }));
		storage.rows.set(dirtyInvalid, localRecord(dirtyInvalid, {
			isSynced: false,
			ownerUserId: OWNER,
			endTime: at(7),
		}));
		storage.rows.set(dirtyDelete, localRecord(dirtyDelete, { isSynced: false, ownerUserId: OWNER }));
		storage.rows.set(foreign, localRecord(foreign, { ownerUserId: OTHER_OWNER }));
		const changes: SyncChange[] = [
			upsertChange(dirtyPushable, { changeId: 1 }),
			upsertChange(dirtyInvalid, { changeId: 2 }),
			upsertChange(foreign, { changeId: 3 }),
			change({ changeId: 4, sessionUuid: foreign, op: 'DELETE', deleted: true }),
			change({ changeId: 5, sessionUuid: dirtyDelete, op: 'DELETE', deleted: true }),
			change({ changeId: 6, sessionUuid: absent, op: 'DELETE', deleted: true }),
			change({ changeId: 7, op: 'DELETE', deleted: true }),
		];
		const result = await applyPullChanges(storage, changes, context());
		assert.deepStrictEqual(result, { applied: 0, skipped: 6, dirtySkippedChangeIds: [1, 5] });
		assert.strictEqual(storage.upserts.length, 0);
		assert.strictEqual(storage.deletes.length, 0);
	});

	test('should skip invalid absent upserts and use context fallbacks when times are supplied', async () => {
		const storage = new FakeStorage();
		const blankProject = randomUUID();
		const blankLanguage = randomUUID();
		const missingTimes = randomUUID();
		const valid = randomUUID();
		const changes: SyncChange[] = [
			upsertChange(blankProject, { changeId: 1, projectName: '   ' }),
			upsertChange(blankLanguage, { changeId: 2, language: '' }),
			change({ changeId: 3, sessionUuid: missingTimes, projectName: 'p', language: 'kotlin' }),
			change({
				changeId: 4,
				sessionUuid: valid,
				projectName: 'p',
				language: 'kotlin',
				startTime: localDateTimeToInstant(at(11)),
				endTime: localDateTimeToInstant(at(11, 30)),
				clientVersion: 3,
			}),
		];
		const result = await applyPullChanges(storage, changes, context());
		assert.deepStrictEqual(result, { applied: 1, skipped: 3, dirtySkippedChangeIds: [] });
		assert.strictEqual(storage.upserts.length, 1);
		const record = storage.upserts[0].records[0];
		assert.strictEqual(record.sessionUuid, valid);
		assert.strictEqual(record.ideName, 'VSCode');
		assert.strictEqual(record.ideVersion, '1.151.0');
		assert.strictEqual(record.startTime, at(11));
		assert.strictEqual(record.endTime, at(11, 30));
		assert.strictEqual(record.lastModified, NOW_LOCAL);
		assert.strictEqual(record.syncedAt, NOW_LOCAL);
		assert.strictEqual(record.syncVersion, 3);
	});

	test('should skip clean upserts that produce a degenerate interval', async () => {
		const storage = new FakeStorage();
		const sessionUuid = randomUUID();
		storage.rows.set(sessionUuid, localRecord(sessionUuid));
		const result = await applyPullChanges(
			storage,
			[upsertChange(sessionUuid, {
				changeId: 1,
				startTime: localDateTimeToInstant(at(9)),
				endTime: undefined,
			})],
			context(),
		);
		assert.deepStrictEqual(result, { applied: 0, skipped: 1, dirtySkippedChangeIds: [] });
		assert.strictEqual(storage.upserts.length, 0);
	});

	test('should count a failed clean delete as skipped and report its change id', async () => {
		const storage = new FakeStorage();
		const sessionUuid = randomUUID();
		storage.rows.set(sessionUuid, localRecord(sessionUuid));
		storage.markDeletedResult = false;
		const result = await applyPullChanges(
			storage,
			[change({ changeId: 9, sessionUuid, op: 'DELETE', deleted: true })],
			context(),
		);
		assert.deepStrictEqual(result, { applied: 0, skipped: 1, dirtySkippedChangeIds: [9] });
		assert.strictEqual(storage.deletes.length, 1);
	});

	test('should treat a clean tombstone delete as already satisfied without a marker', async () => {
		const storage = new FakeStorage();
		const sessionUuid = randomUUID();
		storage.rows.set(sessionUuid, localRecord(sessionUuid, { isDeleted: true }));
		const result = await applyPullChanges(
			storage,
			[change({ changeId: 4, sessionUuid, op: 'DELETE', deleted: true })],
			context(),
		);
		assert.deepStrictEqual(result, { applied: 1, skipped: 0, dirtySkippedChangeIds: [] });
		assert.strictEqual(storage.deletes.length, 0);
		assert.strictEqual(storage.upserts.length, 0);
	});

	test('should skip absent rows with over-bound snapshot text', async () => {
		const storage = new FakeStorage();
		const overProject = randomUUID();
		const overLanguage = randomUUID();
		const result = await applyPullChanges(
			storage,
			[
				upsertChange(overProject, { changeId: 1, projectName: 'p'.repeat(256) }),
				upsertChange(overLanguage, { changeId: 2, language: 'l'.repeat(51) }),
			],
			context(),
		);
		assert.deepStrictEqual(result, { applied: 0, skipped: 2, dirtySkippedChangeIds: [] });
		assert.strictEqual(storage.upserts.length, 0);
	});

	test('should fall back to existing or context IDE fields for over-bound snapshots', async () => {
		const storage = new FakeStorage();
		const existingValid = randomUUID();
		const existingInvalid = randomUUID();
		storage.rows.set(existingValid, localRecord(existingValid));
		storage.rows.set(
			existingInvalid,
			localRecord(existingInvalid, { ideName: 'x'.repeat(101), ideVersion: 'v'.repeat(51) }),
		);
		const result = await applyPullChanges(
			storage,
			[
				upsertChange(existingValid, {
					changeId: 1,
					ideName: 'n'.repeat(101),
					ideVersion: 'v'.repeat(51),
				}),
				upsertChange(existingInvalid, {
					changeId: 2,
					projectName: 'p'.repeat(256),
					ideName: 'n'.repeat(101),
					ideVersion: 'v'.repeat(51),
				}),
			],
			context(),
		);
		assert.deepStrictEqual(result, { applied: 2, skipped: 0, dirtySkippedChangeIds: [] });
		const records = storage.upserts[0].records;
		assert.strictEqual(records[0].ideName, 'OldIDE');
		assert.strictEqual(records[0].ideVersion, '0.1');
		assert.strictEqual(records[1].projectName, 'demo');
		assert.strictEqual(records[1].ideName, 'VSCode');
		assert.strictEqual(records[1].ideVersion, '1.151.0');
	});

	test('should apply creates, clean updates, tombstones and skips against SQLite', async () => {
		await withDatabase(async (db) => {
			const cleanLocal = insertSession(db, sessionInput(at(8), at(8, 30)), OWNER_SCOPE);
			markSynced(db, [cleanLocal.sessionUuid], OWNER_SCOPE, at(8, 31));
			const dirtyLocal = insertSession(db, sessionInput(at(7), at(7, 30)), OWNER_SCOPE);
			const foreignLocal = insertSession(db, sessionInput(at(6), at(6, 30)), OTHER_SCOPE);
			markSynced(db, [foreignLocal.sessionUuid], OTHER_SCOPE, at(6, 31));

			const newUuid = randomUUID();
			const absentUuid = randomUUID();
			const changes: SyncChange[] = [
				upsertChange(newUuid, {
					changeId: 1,
					projectName: 'remote-new',
					language: 'kotlin',
					clientVersion: 4,
					ideName: 'IntelliJ IDEA',
					ideVersion: '2026.2',
				}),
				upsertChange(cleanLocal.sessionUuid, {
					changeId: 2,
					projectName: 'remote-updated',
					language: 'java',
					clientVersion: 7,
					ideName: 'IntelliJ IDEA',
					ideVersion: '2026.3',
					startTime: undefined,
					endTime: undefined,
					clientModifiedAt: undefined,
				}),
				upsertChange(dirtyLocal.sessionUuid, { changeId: 3, projectName: 'remote-dirty' }),
				upsertChange(foreignLocal.sessionUuid, { changeId: 4, projectName: 'remote-foreign' }),
				change({ changeId: 5, sessionUuid: cleanLocal.sessionUuid, op: 'DELETE', deleted: true }),
				change({ changeId: 6, sessionUuid: dirtyLocal.sessionUuid, op: 'DELETE', deleted: true }),
				change({ changeId: 7, sessionUuid: foreignLocal.sessionUuid, op: 'DELETE', deleted: true }),
				change({ changeId: 8, sessionUuid: absentUuid, op: 'DELETE', deleted: true }),
			];
			const result = await applyPullChanges(repoStorage(db), changes, context());
			assert.deepStrictEqual(result, {
				applied: 3,
				skipped: 5,
				dirtySkippedChangeIds: [3, 6],
			});

			const created = await findBySessionUuids(db, [newUuid]);
			assert.strictEqual(created.length, 1);
			assert.strictEqual(created[0].projectName, 'remote-new');
			assert.strictEqual(created[0].language, 'kotlin');
			assert.strictEqual(created[0].platform, 'macOS');
			assert.strictEqual(created[0].ideName, 'IntelliJ IDEA');
			assert.strictEqual(created[0].ideVersion, '2026.2');
			assert.strictEqual(created[0].startTime, at(10));
			assert.strictEqual(created[0].endTime, at(10, 30));
			assert.strictEqual(created[0].lastModified, at(10, 31));
			assert.strictEqual(created[0].syncedAt, NOW_LOCAL);
			assert.strictEqual(created[0].syncVersion, 4);
			assert.strictEqual(created[0].isSynced, true);
			assert.strictEqual(created[0].isDeleted, false);
			assert.strictEqual(created[0].ownerUserId, OWNER);

			const tombstone = await findBySessionUuids(db, [cleanLocal.sessionUuid]);
			assert.strictEqual(tombstone.length, 1);
			assert.strictEqual(tombstone[0].isDeleted, true);
			assert.strictEqual(tombstone[0].projectName, 'remote-updated');
			assert.strictEqual(tombstone[0].language, 'java');
			assert.strictEqual(tombstone[0].ideName, 'IntelliJ IDEA');
			assert.strictEqual(tombstone[0].ideVersion, '2026.3');
			assert.strictEqual(tombstone[0].platform, 'darwin');
			assert.strictEqual(tombstone[0].userId, cleanLocal.userId);
			assert.strictEqual(tombstone[0].syncVersion, 7);
			assert.strictEqual(tombstone[0].syncedAt, NOW_LOCAL);

			const dirty = await findBySessionUuids(db, [dirtyLocal.sessionUuid]);
			assert.strictEqual(dirty[0].projectName, 'demo');
			assert.strictEqual(dirty[0].isSynced, false);
			assert.strictEqual(dirty[0].isDeleted, false);

			const foreign = await findBySessionUuids(db, [foreignLocal.sessionUuid]);
			assert.strictEqual(foreign[0].projectName, 'demo');
			assert.strictEqual(foreign[0].ownerUserId, OTHER_OWNER);
			assert.strictEqual(foreign[0].isSynced, true);
			assert.strictEqual(foreign[0].isDeleted, false);

			assert.strictEqual((await findBySessionUuids(db, [absentUuid])).length, 0);
		});
	});

	test('should recreate a clean tombstone from an upsert against SQLite', async () => {
		await withDatabase(async (db) => {
			const removed = insertSession(db, sessionInput(at(8), at(8, 30)), OWNER_SCOPE);
			markSynced(db, [removed.sessionUuid], OWNER_SCOPE, at(8, 31));
			assert.strictEqual(markDeleted(db, removed.sessionUuid, OWNER_SCOPE), true);
			const result = await applyPullChanges(
				repoStorage(db),
				[upsertChange(removed.sessionUuid, {
					changeId: 1,
					projectName: 'resurrected',
					language: 'rust',
					clientVersion: 2,
				})],
				context(),
			);
			assert.deepStrictEqual(result, { applied: 1, skipped: 0, dirtySkippedChangeIds: [] });
			const rows = await findBySessionUuids(db, [removed.sessionUuid]);
			assert.strictEqual(rows[0].isDeleted, false);
			assert.strictEqual(rows[0].isSynced, true);
			assert.strictEqual(rows[0].projectName, 'resurrected');
			assert.strictEqual(rows[0].language, 'rust');
			assert.strictEqual(rows[0].syncVersion, 2);
			assert.strictEqual(rows[0].startTime, at(10));
			assert.strictEqual(rows[0].endTime, at(10, 30));
			assert.strictEqual(rows[0].syncedAt, NOW_LOCAL);
		});
	});

	test('should report dirty conflicts when a row turns dirty between prefetch and upsert', async () => {
		await withDatabase(async (db) => {
			const cleanLocal = insertSession(db, sessionInput(at(8), at(8, 30)), OWNER_SCOPE);
			markSynced(db, [cleanLocal.sessionUuid], OWNER_SCOPE, at(8, 31));
			const baseStorage = repoStorage(db);
			let mutated = false;
			const storage: PullApplyStorage = {
				findBySessionUuids: (sessionUuids) => baseStorage.findBySessionUuids(sessionUuids),
				upsertSyncedSessions: async (records, ownerUserId) => {
					if (!mutated) {
						mutated = true;
						db.prepare('UPDATE coding_sessions SET is_synced = 0 WHERE session_uuid = ?').run(
							cleanLocal.sessionUuid,
						);
					}
					return baseStorage.upsertSyncedSessions(records, ownerUserId);
				},
				markDeleted: (sessionUuid, owner) => baseStorage.markDeleted(sessionUuid, owner),
			};
			const result = await applyPullChanges(
				storage,
				[
					upsertChange(cleanLocal.sessionUuid, { changeId: 10, projectName: 'first-update' }),
					change({ changeId: 11, sessionUuid: randomUUID(), op: 'DELETE', deleted: true }),
					upsertChange(cleanLocal.sessionUuid, { changeId: 12, projectName: 'second-update' }),
				],
				context(),
			);
			assert.deepStrictEqual(result, {
				applied: 0,
				skipped: 3,
				dirtySkippedChangeIds: [10, 12],
			});
			const rows = await findBySessionUuids(db, [cleanLocal.sessionUuid]);
			assert.strictEqual(rows[0].isSynced, false);
			assert.strictEqual(rows[0].projectName, 'demo');
		});
	});

	test('should count duplicate and redelivered tombstone deletes as applied', async () => {
		await withDatabase(async (db) => {
			const cleanLocal = insertSession(db, sessionInput(at(8), at(8, 30)), OWNER_SCOPE);
			markSynced(db, [cleanLocal.sessionUuid], OWNER_SCOPE, at(8, 31));
			const deleteChange = (changeId: number): SyncChange =>
				change({ changeId, sessionUuid: cleanLocal.sessionUuid, op: 'DELETE', deleted: true });
			const first = await applyPullChanges(
				repoStorage(db),
				[deleteChange(1), deleteChange(2)],
				context(),
			);
			assert.deepStrictEqual(first, { applied: 2, skipped: 0, dirtySkippedChangeIds: [] });
			const rows = await findBySessionUuids(db, [cleanLocal.sessionUuid]);
			assert.strictEqual(rows[0].isDeleted, true);
			const redelivered = await applyPullChanges(repoStorage(db), [deleteChange(1)], context());
			assert.deepStrictEqual(redelivered, {
				applied: 1,
				skipped: 0,
				dirtySkippedChangeIds: [],
			});
		});
	});
});
