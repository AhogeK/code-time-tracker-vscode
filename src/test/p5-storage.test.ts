import * as assert from 'assert';
import { randomUUID } from 'crypto';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from '../common/errors';
import {
	importSessions,
	listSessionsForExport,
	markDeleted,
	markSynced,
	insertSession,
} from '../storage/repositories';
import { MAX_EXPORT_QUERY_LIMIT } from '../storage/models';
import { openExistingDatabase } from '../storage/database';
import { parseListSessionsForExportParams } from '../storage/params';
import { StorageClient } from '../storage/client';
import { formatLocalDateTime } from '../storage/time';
import type { OwnerScope } from '../storage/models';
import { createFixtureDatabase, withTempDatabase } from './fixtures';
import { join } from 'path';

const WORKER_SCRIPT = join(__dirname, '..', '..', 'dist', 'storage-worker.js');

function at(hour: number, minute = 0): string {
	return formatLocalDateTime(new Date(2026, 0, 1, hour, minute, 0));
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

function input(startTime: string, endTime: string) {
	return {
		projectName: 'demo',
		language: 'typescript',
		platform: 'darwin',
		ideName: 'VSCode',
		startTime,
		endTime,
	};
}

function importInput(sessionUuid: string) {
	return {
		sessionUuid,
		userId: 'legacy-user',
		projectName: 'imported',
		language: 'java',
		platform: 'macOS',
		ideName: 'IntelliJ IDEA',
		startTime: at(1),
		endTime: at(2),
		lastModified: at(2),
	};
}

suite('P5 storage extensions', () => {
	test('should validate and apply the optional export query limit', async () => {
		await withDatabase((db) => {
			const owner: OwnerScope = { kind: 'unbound' };
			insertSession(db, input(at(9), at(10)), owner);
			insertSession(db, input(at(8), at(9)), owner);
			insertSession(db, input(at(10), at(11)), owner);
			assert.strictEqual(listSessionsForExport(db).length, 3);
			const limited = listSessionsForExport(db, undefined, undefined, 2);
			assert.deepStrictEqual(
				limited.map((row) => row.startTime),
				[at(8), at(9)],
			);
			assert.strictEqual(listSessionsForExport(db, undefined, undefined, MAX_EXPORT_QUERY_LIMIT).length, 3);
			assert.strictEqual(
				listSessionsForExport(db, at(8), at(10), 1).map((row) => row.startTime).length,
				1,
			);
			for (const limit of [0, -1, 1.5, MAX_EXPORT_QUERY_LIMIT + 1]) {
				assert.throws(
					() => listSessionsForExport(db, undefined, undefined, limit),
					(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
				);
			}
		});
	});

	test('should validate export limit parameters at the RPC boundary', () => {
		assert.strictEqual(parseListSessionsForExportParams({}).limit, undefined);
		assert.strictEqual(parseListSessionsForExportParams({ limit: 1 }).limit, 1);
		assert.strictEqual(parseListSessionsForExportParams({ limit: MAX_EXPORT_QUERY_LIMIT }).limit, MAX_EXPORT_QUERY_LIMIT);
		for (const limit of [0, -1, 1.5, MAX_EXPORT_QUERY_LIMIT + 1, '1']) {
			assert.throws(
				() => parseListSessionsForExportParams({ limit }),
				(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
			);
		}
	});

	test('should skip case-variant and soft-deleted UUIDs while preserving the first UUID text', async () => {
		await withDatabase((db) => {
			const owner: OwnerScope = { kind: 'unbound' };
			const upper = '11111111-1111-4111-8111-111111111111'.toUpperCase();
			db.prepare(
				`INSERT INTO coding_sessions(session_uuid, user_id, project_name, language, platform, ide_name,
				 start_time, end_time, last_modified, is_deleted, is_synced, owner_user_id)
				 VALUES (?, 'legacy', 'existing', 'java', 'macOS', 'IntelliJ IDEA', ?, ?, ?, 0, 0, NULL)`,
			).run(upper, at(1), at(2), at(2));
			const deleted = importInput('33333333-3333-4333-8333-333333333333');
			importSessions(db, [deleted], owner);
			markSynced(db, [deleted.sessionUuid], { kind: 'bound', userId: 'account-a' }, at(2));
			markDeleted(db, deleted.sessionUuid, { kind: 'bound', userId: 'account-a' });

			const lower = upper.toLowerCase();
			const mixed = '44444444-4444-4444-8444-444444444444';
			const result = importSessions(
				db,
				[
					importInput(lower),
					importInput(lower.toUpperCase()),
					importInput(mixed),
					importInput(mixed.toLowerCase()),
					importInput(deleted.sessionUuid),
				],
				owner,
			);
			assert.deepStrictEqual(result, { inserted: 1, skipped: 4 });
			const rows = db.prepare('SELECT session_uuid AS uuid FROM coding_sessions ORDER BY session_uuid').all();
			assert.deepStrictEqual(
				rows.map((row) => row.uuid),
				[deleted.sessionUuid, mixed, upper].sort(),
			);
			const kept = db.prepare('SELECT project_name AS project FROM coding_sessions WHERE session_uuid = ?').get(upper);
			assert.strictEqual(kept?.project, 'existing');
		});
	});

	test('should apply flexible export range overlap semantics at boundaries and minute/fraction timestamps', async () => {
		await withDatabase((db) => {
			const insertRaw = db.prepare(
				`INSERT INTO coding_sessions(session_uuid, user_id, project_name, language, platform, ide_name,
				 start_time, end_time, last_modified, is_deleted, is_synced, owner_user_id)
				 VALUES (?, 'legacy', 'demo', 'typescript', 'macOS', 'VSCode', ?, ?, ?, 0, 0, NULL)`,
			);
			insertRaw.run('inside', '2026-01-01T09:00:00', '2026-01-01T10:00:00', '2026-01-01T10:00:00');
			insertRaw.run('cross-start', '2025-12-31T23:30:00', '2026-01-01T00:30:00', '2026-01-01T00:30:00');
			insertRaw.run('cross-end', '2026-01-01T23:30:00', '2026-01-02T00:30:00', '2026-01-02T00:30:00');
			insertRaw.run('ends-at-start', '2025-12-31T23:00:00', '2026-01-01T00:00:00', '2026-01-01T00:00:00');
			insertRaw.run('starts-at-end', '2026-01-02T00:00:00', '2026-01-02T01:00:00', '2026-01-02T01:00:00');
			insertRaw.run('minute', '2026-01-01T10:30', '2026-01-01T11:00', '2026-01-01T11:00');
			insertRaw.run('fraction', '2026-01-01T11:30:00.500', '2026-01-01T12:00:00.250', '2026-01-01T12:00:00');

			const start = '2026-01-01T00:00:00';
			const end = '2026-01-02T00:00:00';
			const rows = listSessionsForExport(db, start, end);
			assert.deepStrictEqual(
				rows.map((row) => row.sessionUuid),
				['cross-start', 'inside', 'minute', 'fraction', 'cross-end'],
			);
			const limited = listSessionsForExport(db, start, end, 2);
			assert.deepStrictEqual(
				limited.map((row) => row.sessionUuid),
				['cross-start', 'inside'],
			);
		});
	});

	test('should round-trip four-digit years 0100 through the storage RPC', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const client = new StorageClient(WORKER_SCRIPT, databasePath);
			await client.initialize();
			try {
				const owner: OwnerScope = { kind: 'unbound' };
				const imported = await client.importSessions(
					[
						{
							...importInput('55555555-5555-4555-8555-555555555555'),
							startTime: '0100-02-28T09:00:00',
							endTime: '0100-02-28T10:00:00',
							lastModified: '0100-02-28T10:00:00',
						},
					],
					owner,
				);
				assert.deepStrictEqual(imported, { inserted: 1, skipped: 0 });
				const exported = await client.listSessionsForExport(
					'0100-02-28T00:00:00',
					'0100-03-01T00:00:00',
				);
				assert.strictEqual(exported.length, 1);
				assert.strictEqual(exported[0].startTime, '0100-02-28T09:00:00');
				assert.strictEqual(exported[0].endTime, '0100-02-28T10:00:00');
			} finally {
				await client.dispose();
			}
		});
	});

	test('should round-trip the export query limit over the storage worker RPC', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const client = new StorageClient(WORKER_SCRIPT, databasePath);
			await client.initialize();
			try {
				const owner: OwnerScope = { kind: 'unbound' };
				await client.insertSession({ ...input(at(8), at(9)), projectName: 'first' }, owner);
				await client.insertSession({ ...input(at(9), at(10)), projectName: 'second' }, owner);
				const limited = await client.listSessionsForExport(undefined, undefined, 1);
				assert.strictEqual(limited.length, 1);
				assert.strictEqual(limited[0].projectName, 'first');
				assert.strictEqual((await client.listSessionsForExport(undefined, undefined, 2)).length, 2);
				await assert.rejects(
					() => client.listSessionsForExport(undefined, undefined, 0),
					(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
				);
				await assert.rejects(
					() => client.listSessionsForExport(undefined, undefined, MAX_EXPORT_QUERY_LIMIT + 1),
					(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
				);
				const imported = await client.importSessions([importInput(randomUUID())], owner);
				assert.deepStrictEqual(imported, { inserted: 1, skipped: 0 });
			} finally {
				await client.dispose();
			}
		});
	});
});
