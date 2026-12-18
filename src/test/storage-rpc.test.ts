import * as assert from 'assert';
import { randomUUID } from 'crypto';
import { writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { Worker } from 'worker_threads';
import { AppError } from '../common/errors';
import { StorageClient } from '../storage/client';
import { deserializeError, extractResponseId } from '../storage/protocol';
import type { OwnerScope } from '../storage/models';
import { createFixtureDatabase, withTempDatabase } from './fixtures';

const WORKER_SCRIPT = join(__dirname, '..', '..', 'dist', 'storage-worker.js');
const OWNER_A: OwnerScope = { kind: 'bound', userId: 'account-a' };
const OWNER_B: OwnerScope = { kind: 'bound', userId: 'account-b' };
const DEVICE_ID = randomUUID();

function clientFor(databasePath: string): StorageClient {
	return new StorageClient(WORKER_SCRIPT, databasePath);
}

function sendRaw(request: unknown, expectId: number): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(WORKER_SCRIPT);
		worker.on('message', (value: unknown) => {
			if (extractResponseId(value) === expectId) {
				worker.terminate().finally(() => resolve(value));
			}
		});
		worker.on('error', reject);
		worker.postMessage(request);
	});
}

function sendPair(malformed: unknown, expectId: number): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(WORKER_SCRIPT);
		worker.on('message', (value: unknown) => {
			if (extractResponseId(value) === expectId) {
				worker.terminate().finally(() => resolve(value));
			}
		});
		worker.on('error', reject);
		worker.postMessage(malformed);
		worker.postMessage({ id: expectId, method: 'dispose', params: {} });
	});
}

suite('Storage RPC client', () => {
	test('should round-trip session, cursor, import/export and account-switch methods across the worker', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const client = clientFor(databasePath);
			await client.initialize();
			try {
				const installationId = await client.getOrCreateInstallationId();
				assert.match(installationId, /^[0-9a-f-]{36}$/);
				const inserted = await client.insertSession(
					{
						projectName: 'demo',
						language: 'typescript',
						platform: 'darwin',
						ideName: 'VSCode',
						ideVersion: '1.151.0',
						startTime: '2026-01-01T09:00:00',
						endTime: '2026-01-01T10:00:00',
					},
					OWNER_A,
				);
				assert.strictEqual(inserted.ownerUserId, 'account-a');
				assert.strictEqual((await client.findBySessionUuid(inserted.sessionUuid))?.sessionUuid, inserted.sessionUuid);
				assert.strictEqual(
					(await client.findBySessionUuidForOwner(inserted.sessionUuid, OWNER_A))?.sessionUuid,
					inserted.sessionUuid,
				);
				assert.strictEqual((await client.findBySessionUuids([inserted.sessionUuid])).length, 1);
				const range = await client.listByTimeRange('2026-01-01T00:00:00', '2026-01-02T00:00:00', OWNER_A);
				assert.strictEqual(range.length, 1);
				assert.strictEqual((await client.listDirty(OWNER_A)).length, 1);
				assert.strictEqual((await client.markSynced([inserted.sessionUuid], OWNER_A, '2026-01-01T10:05:00')), 1);
				assert.strictEqual(await client.markDeleted(inserted.sessionUuid, OWNER_A), true);

				const imported = await client.importSessions(
					[
						{
							sessionUuid: randomUUID(),
							userId: 'legacy-user',
							projectName: 'imported',
							language: 'java',
							platform: 'macOS',
							ideName: 'IntelliJ IDEA',
							startTime: '2026-01-01T11:00:00',
							endTime: '2026-01-01T11:30:00',
							lastModified: '2026-01-01T11:30:00',
						},
					],
					{ kind: 'unbound' },
				);
				assert.deepStrictEqual(imported, { inserted: 1, skipped: 0 });
				const upserted = await client.upsertSyncedSessions(
					[
						{
							sessionUuid: randomUUID(),
							projectName: '',
							language: '',
							ideVersion: '',
							platform: 'Linux',
							ideName: 'VSCode',
							startTime: '2026-01-01T11:40:00',
							endTime: '2026-01-01T11:50:00',
							lastModified: '2026-01-01T11:50:00',
							syncedAt: '2026-01-01T11:51:00',
							syncVersion: 2,
						},
					],
					'account-a',
				);
				assert.deepStrictEqual(upserted, { applied: 1, skipped: 0 });
				const exported = await client.listSessionsForExport();
				assert.strictEqual(exported.length, 2);
				assert.strictEqual(exported[0].projectName, 'imported');

				await client.setPullCursor(installationId, DEVICE_ID, 7, '2026-01-01T12:00:00');
				assert.strictEqual(await client.getPullCursor(DEVICE_ID), 7);
				await client.setPullCursor(installationId, DEVICE_ID, 3, '2026-01-01T12:01:00');
				assert.strictEqual(await client.getPullCursor(DEVICE_ID), 7);
				await client.setPushAt(installationId, DEVICE_ID, '2026-01-01T12:02:00');
				assert.strictEqual(await client.getLastPushAt(DEVICE_ID), '2026-01-01T12:02:00');
				await client.setLastSyncAt(installationId, DEVICE_ID, '2026-01-01T12:03:00');
				assert.strictEqual(await client.getLastSyncAt(DEVICE_ID), '2026-01-01T12:03:00');
				await client.clearCursor(DEVICE_ID);
				assert.strictEqual(await client.getPullCursor(DEVICE_ID), 0);

				const switched = await client.switchAccount(
					'account-a',
					installationId,
					DEVICE_ID,
					'2026-01-01T13:00:00',
				);
				assert.strictEqual(switched.cursorRowsDeleted, 0);
			} finally {
				await client.dispose();
			}
		});
	});

	test('should round-trip checkpoint writes across the worker', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const client = clientFor(databasePath);
			await client.initialize();
			try {
				const checkpointUuid = randomUUID();
				const checkpointStart = new Date(2026, 0, 1, 8, 0, 0).getTime();
				const checkpoint = await client.saveSessionCheckpoint(
					{
						sessionUuid: checkpointUuid,
						projectName: 'demo',
						language: 'typescript',
						platform: 'macOS',
						ideName: 'VSCode',
						ideVersion: '1.151.0',
						startTimeMs: checkpointStart,
						endTimeMs: checkpointStart + 30_000,
					},
					OWNER_A,
				);
				assert.strictEqual(checkpoint.sessionUuid, checkpointUuid);
				assert.strictEqual(checkpoint.startTime, '2026-01-01T08:00:00');
				assert.strictEqual(checkpoint.endTime, '2026-01-01T08:00:30');
				const extended = await client.saveSessionCheckpoint(
					{
						sessionUuid: checkpointUuid,
						projectName: 'demo',
						language: 'typescript',
						platform: 'macOS',
						ideName: 'VSCode',
						ideVersion: '1.151.0',
						startTimeMs: checkpointStart,
						endTimeMs: checkpointStart + 60_000,
					},
					OWNER_A,
				);
				assert.strictEqual(extended.endTime, '2026-01-01T08:01:00');
				assert.strictEqual(extended.syncVersion, 1);
				assert.strictEqual(extended.startTime, '2026-01-01T08:00:00');
			} finally {
				await client.dispose();
			}
		});
	});

	test('should compute a stats snapshot through the worker with owner scoping', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const client = clientFor(databasePath);
			await client.initialize();
			try {
				await client.insertSession(
					{
						projectName: 'demo',
						language: 'typescript',
						platform: 'darwin',
						ideName: 'VSCode',
						ideVersion: '1.151.0',
						startTime: '2026-01-01T09:00:00',
						endTime: '2026-01-01T09:30:00',
					},
					OWNER_A,
				);
				await client.insertSession(
					{
						projectName: 'other',
						language: 'kotlin',
						platform: 'darwin',
						ideName: 'VSCode',
						ideVersion: '1.151.0',
						startTime: '2026-01-01T10:00:00',
						endTime: '2026-01-01T10:20:00',
					},
					OWNER_B,
				);
				const nowMs = Date.UTC(2026, 0, 1, 12, 0, 0);
				const snapshotA = await client.computeStatsSnapshot(OWNER_A, nowMs);
				assert.strictEqual(snapshotA.summary.total, 1800);
				assert.deepStrictEqual(snapshotA.projects, [{ name: 'demo', seconds: 1800 }]);
				assert.deepStrictEqual(snapshotA.languages, [{ name: 'TypeScript', seconds: 1800 }]);
				const snapshotAll = await client.computeStatsSnapshot({ kind: 'unbound' }, nowMs);
				assert.strictEqual(snapshotAll.summary.total, 3000);
			} finally {
				await client.dispose();
			}
		});
	});

	test('should compute filtered summary and view snapshot through the worker', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const client = clientFor(databasePath);
			await client.initialize();
			try {
				await client.insertSession(
					{
						projectName: 'demo',
						language: 'typescript',
						platform: 'darwin',
						ideName: 'VSCode',
						ideVersion: '1.151.0',
						startTime: '2026-01-01T09:00:00',
						endTime: '2026-01-01T09:30:00',
					},
					OWNER_A,
				);
				await client.insertSession(
					{
						projectName: 'other',
						language: 'kotlin',
						platform: 'darwin',
						ideName: 'VSCode',
						ideVersion: '1.151.0',
						startTime: '2026-01-01T10:00:00',
						endTime: '2026-01-01T10:20:00',
					},
					OWNER_A,
				);
				const nowMs = Date.UTC(2026, 0, 1, 12, 0, 0);
				const all = await client.computeStatsSummary(OWNER_A, nowMs);
				assert.strictEqual(all.total, 3000);
				assert.strictEqual(all.today, 3000);
				const demo = await client.computeStatsSummary(OWNER_A, nowMs, 'demo');
				assert.strictEqual(demo.total, 1800);
				const none = await client.computeStatsSummary(OWNER_A, nowMs, 'missing');
				assert.strictEqual(none.total, 0);

				const view = await client.computeStatsViewSnapshot(OWNER_A, nowMs);
				assert.strictEqual(view.summary.total, 3000);
				assert.deepStrictEqual(view.projects.map((entry) => entry.name).sort(), ['demo', 'other']);
				const otherView = await client.computeStatsViewSnapshot(OWNER_A, nowMs, 'other');
				assert.strictEqual(otherView.summary.total, 1200);
				assert.deepStrictEqual(otherView.projects, [{ name: 'other', seconds: 1200 }]);
				assert.deepStrictEqual(otherView.languages, [{ name: 'Kotlin', seconds: 1200 }]);
				const foreign = await client.computeStatsViewSnapshot(OWNER_B, nowMs, 'demo');
				assert.strictEqual(foreign.summary.total, 0);
			} finally {
				await client.dispose();
			}
		});
	});

	test('should reject malformed filtered stats parameters at the worker boundary', async () => {
		const badPayloads: unknown[] = [
			{ owner: { kind: 'unbound' }, nowMs: 1000, projectName: '' },
			{ owner: { kind: 'unbound' }, nowMs: 1000, projectName: '   ' },
			{ owner: { kind: 'unbound' }, nowMs: 1000, projectName: 'a\u0000b' },
			{ owner: { kind: 'unbound' }, nowMs: 1000, projectName: 'x'.repeat(256) },
			{ owner: { kind: 'unbound' }, nowMs: 1000, projectName: 5 },
			{ owner: { kind: 'unbound' }, nowMs: 1000, extra: true },
		];
		for (let index = 0; index < badPayloads.length; index += 1) {
			const id = 300 + index;
			const response = await sendRaw(
				{ id, method: index % 2 === 0 ? 'computeStatsSummary' : 'computeStatsViewSnapshot', params: badPayloads[index] },
				id,
			);
			assert.ok(
				typeof response === 'object' && response !== null && 'ok' in response && response.ok === false,
				`payload ${index} should be rejected`,
			);
		}
	});

	test('should reject malformed stats responses at the client boundary', async () => {
		const fake = Object.create(StorageClient.prototype) as StorageClient;
		Object.defineProperty(fake, 'request', {
			value: async () => ({ invalid: true }),
		});
		await assert.rejects(
			() => fake.computeStatsSummary(OWNER_A, 1000),
			(error: unknown) => error instanceof AppError && error.code === 'UNKNOWN',
		);
		await assert.rejects(
			() => fake.computeStatsViewSnapshot(OWNER_A, 1000),
			(error: unknown) => error instanceof AppError && error.code === 'UNKNOWN',
		);
	});

	test('should reject malformed stats snapshot parameters at the worker boundary', async () => {
		const extraKey = await sendRaw(
			{
				id: 21,
				method: 'computeStatsSnapshot',
				params: { owner: { kind: 'unbound' }, nowMs: 1000, extra: true },
			},
			21,
		);
		assert.ok(typeof extraKey === 'object' && extraKey !== null && 'ok' in extraKey && extraKey.ok === false);
		const negative = await sendRaw(
			{
				id: 22,
				method: 'computeStatsSnapshot',
				params: { owner: { kind: 'unbound' }, nowMs: -5 },
			},
			22,
		);
		assert.ok(typeof negative === 'object' && negative !== null && 'ok' in negative && negative.ok === false);
		const tooLarge = await sendRaw(
			{
				id: 23,
				method: 'computeStatsSnapshot',
				params: { owner: { kind: 'unbound' }, nowMs: Date.UTC(10000, 0, 1) },
			},
			23,
		);
		assert.ok(typeof tooLarge === 'object' && tooLarge !== null && 'ok' in tooLarge && tooLarge.ok === false);
	});

	test('should reject requests before initialize and after dispose without hanging', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const client = clientFor(databasePath);
			await assert.rejects(
				() => client.getPullCursor(DEVICE_ID),
				(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
			);
			await client.initialize();
			await client.dispose();
			await client.dispose();
			await assert.rejects(
				() => client.getPullCursor(DEVICE_ID),
				(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
			);
		});
	});

	test('should reject with a path-free error when the database is missing', async () => {
		await withTempDatabase(async (databasePath) => {
			const client = clientFor(databasePath);
			let caught: unknown;
			try {
				await client.initialize();
			} catch (error) {
				caught = error;
			} finally {
				await client.dispose();
			}
			assert.ok(caught instanceof AppError);
			assert.strictEqual(caught.code, 'DATABASE_NOT_FOUND');
			assert.ok(caught.hint);
			assert.ok(!caught.message.includes(databasePath));
			assert.ok(!caught.message.includes(databasePath.slice(0, databasePath.lastIndexOf('/'))));
		});
	});

	test('should reject concurrent initialization consistently and support concurrent callers', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const client = clientFor(databasePath);
			try {
				await Promise.all([client.initialize(), client.initialize(), client.initialize()]);
				assert.match(await client.getOrCreateInstallationId(), /^[0-9a-f-]{36}$/);
			} finally {
				await client.dispose();
			}
		});
	});

	test('should stay disposed when dispose races with initialize and reject later initialization', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const client = clientFor(databasePath);
			const starting = client.initialize().then(
				() => null,
				(error: unknown) => error,
			);
			const disposing = client.dispose();
			await disposing;
			assert.ok((await starting) instanceof AppError);
			await assert.rejects(
				() => client.initialize(),
				(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
			);
			await assert.rejects(
				() => client.getPullCursor(DEVICE_ID),
				(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
			);
		});
	});

	test('should reject unbound owner scope for markDeleted at the worker boundary', async () => {
		const response = await sendRaw(
			{
				id: 7,
				method: 'markDeleted',
				params: { sessionUuid: randomUUID(), owner: { kind: 'unbound' } },
			},
			7,
		);
		assert.ok(typeof response === 'object' && response !== null && 'ok' in response && response.ok === false);
	});

	test('should reject malformed checkpoint parameters at the worker boundary', async () => {
		const unknownKey = await sendRaw(
			{
				id: 9,
				method: 'saveSessionCheckpoint',
				params: {
					input: {
						sessionUuid: randomUUID(),
						projectName: 'demo',
						language: 'typescript',
						platform: 'macOS',
						ideName: 'VSCode',
						startTimeMs: 0,
						endTimeMs: 1000,
						extra: 'nope',
					},
					owner: { kind: 'unbound' },
				},
			},
			9,
		);
		assert.ok(typeof unknownKey === 'object' && unknownKey !== null && 'ok' in unknownKey && unknownKey.ok === false);

		const badUuid = await sendRaw(
			{
				id: 10,
				method: 'saveSessionCheckpoint',
				params: {
					input: {
						sessionUuid: 'not-a-uuid',
						projectName: 'demo',
						language: 'typescript',
						platform: 'macOS',
						ideName: 'VSCode',
						startTimeMs: 0,
						endTimeMs: 1000,
					},
					owner: { kind: 'unbound' },
				},
			},
			10,
		);
		assert.ok(typeof badUuid === 'object' && badUuid !== null && 'ok' in badUuid && badUuid.ok === false);
	});

	test('should settle pending requests when disposed during an in-flight request', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const client = clientFor(databasePath);
			await client.initialize();
			const pending = client.getPullCursor(DEVICE_ID).then(
				() => null,
				(error: unknown) => error,
			);
			await client.dispose();
			const outcome = await pending;
			assert.ok(outcome instanceof AppError && outcome.code === 'DATABASE_ERROR');
		});
	});

	test('should reject with an error when the worker script cannot be loaded', async () => {
		const client = new StorageClient('/nonexistent/ctt-storage-worker.js', '/tmp/none.db');
		await assert.rejects(
			() => client.initialize(),
			(error: unknown) => error instanceof AppError && error.code === 'DATABASE_ERROR',
		);
		await client.dispose();
	});

	test('should ignore malformed and prototype-polluted requests while staying alive', async () => {
		const ignored = await sendPair({ id: 1, method: 'constructor', params: {} }, 2);
		assert.strictEqual(typeof ignored, 'object');
		if (typeof ignored === 'object' && ignored !== null && 'ok' in ignored) {
			assert.strictEqual(ignored.ok, true);
		}
		const polluted = JSON.parse('{"id":1,"method":"getPullCursor","params":{"deviceId":"d","__proto__":{"x":1}}}');
		const afterPolluted = await sendPair(polluted, 2);
		assert.strictEqual(typeof afterPolluted, 'object');

		const badParams = await sendRaw(
			{ id: 3, method: 'insertSession', params: { input: [], owner: { kind: 'bound', userId: 'x' } } },
			3,
		);
		assert.strictEqual(typeof badParams, 'object');
		if (typeof badParams === 'object' && badParams !== null && 'ok' in badParams) {
			assert.strictEqual(badParams.ok, false);
		}
	});

	test('should reject a pending request when a matching-id response is malformed', async () => {
		await withTempDatabase(async (databasePath) => {
			const scriptPath = join(dirname(databasePath), 'malformed-worker.js');
			writeFileSync(
				scriptPath,
				"const { parentPort } = require('worker_threads'); parentPort.on('message', (msg) => parentPort.postMessage({ id: msg.id, ok: true }));",
			);
			const client = new StorageClient(scriptPath, databasePath);
			try {
				await assert.rejects(
					() => client.initialize(),
					(error: unknown) => error instanceof AppError && error.code === 'DATABASE_ERROR',
				);
			} finally {
				await client.dispose();
			}
		});
	});

	test('should not let a stale worker exit kill the replacement worker after retry', async () => {
		await withTempDatabase(async (databasePath) => {
			const directory = dirname(databasePath);
			const scriptPath = join(directory, 'crash-once-worker.js');
			const markerPath = join(directory, 'crashed-once');
			writeFileSync(
				scriptPath,
				[
					"const fs = require('fs');",
					"const { parentPort } = require('worker_threads');",
					`const marker = ${JSON.stringify(markerPath)};`,
					"if (!fs.existsSync(marker)) { fs.writeFileSync(marker, '1'); throw new Error('simulated worker crash'); }",
					"parentPort.on('message', (msg) => parentPort.postMessage({ id: msg.id, ok: true, result: msg.method === 'getPullCursor' ? 0 : null }));",
				].join('\n'),
			);
			const client = new StorageClient(scriptPath, databasePath);
			const first = await client.initialize().then(
				() => null,
				(error: unknown) => error,
			);
			assert.ok(first instanceof AppError);
			try {
				await client.initialize();
				assert.strictEqual(await client.getPullCursor(DEVICE_ID), 0);
			} finally {
				await client.dispose();
			}
		});
	});

	test('should reject a pending request when a ready worker crashes', async () => {
		await withTempDatabase(async (databasePath) => {
			const scriptPath = join(dirname(databasePath), 'crash-after-init-worker.js');
			writeFileSync(
				scriptPath,
				[
					"const { parentPort } = require('worker_threads');",
					"parentPort.on('message', (msg) => {",
					"  if (msg.method === 'initialize' || msg.method === 'dispose') { parentPort.postMessage({ id: msg.id, ok: true, result: null }); return; }",
					"  throw new Error('simulated mid-request crash');",
					'});',
				].join('\n'),
			);
			const client = new StorageClient(scriptPath, databasePath);
			try {
				await client.initialize();
				const outcome = await client.getPullCursor(DEVICE_ID).then(
					() => null,
					(error: unknown) => error,
				);
				assert.ok(outcome instanceof AppError && outcome.code === 'DATABASE_ERROR');
			} finally {
				await client.dispose();
			}
		});
	});

	test('should bound dispose shutdown when the worker never answers', async function () {
		this.timeout(5000);
		await withTempDatabase(async (databasePath) => {
			const scriptPath = join(dirname(databasePath), 'silent-worker.js');
			writeFileSync(scriptPath, "const { parentPort } = require('worker_threads'); parentPort.on('message', () => {});");
			const client = new StorageClient(scriptPath, databasePath);
			const starting = client.initialize().then(
				() => null,
				(error: unknown) => error,
			);
			await client.dispose();
			assert.ok((await starting) instanceof AppError);
		});
	});

	test('should fall back to UNKNOWN for malformed serialized errors', () => {
		const fromBadCode = deserializeError({ code: 'NOT_A_CODE', message: 'bad' });
		assert.strictEqual(fromBadCode.code, 'UNKNOWN');
		const fromEmpty = deserializeError({});
		assert.strictEqual(fromEmpty.code, 'UNKNOWN');
	});

	test('should round-trip synced marks and account-filtered pull cursors across the worker', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const client = clientFor(databasePath);
			await client.initialize();
			try {
				const inserted = await client.insertSession(
					{
						projectName: 'demo',
						language: 'typescript',
						platform: 'darwin',
						ideName: 'VSCode',
						ideVersion: '1.151.0',
						startTime: '2026-01-01T09:00:00',
						endTime: '2026-01-01T09:30:00',
					},
					OWNER_A,
				);
				assert.strictEqual(
					await client.markSyncedIfUnchanged(
						[
							{
								sessionUuid: inserted.sessionUuid,
								syncVersion: inserted.syncVersion,
								lastModified: inserted.lastModified,
							},
						],
						OWNER_A,
						'2026-01-01T10:05:00',
					),
					1,
				);
				const marked = await client.findBySessionUuid(inserted.sessionUuid);
				assert.strictEqual(marked?.isSynced, true);
				assert.strictEqual(marked?.syncedAt, '2026-01-01T10:05:00');
				assert.strictEqual(
					await client.markSyncedIfUnchanged(
						[
							{
								sessionUuid: inserted.sessionUuid,
								syncVersion: 99,
								lastModified: inserted.lastModified,
							},
						],
						OWNER_A,
						'2026-01-01T10:06:00',
					),
					0,
				);
				const afterMismatch = await client.findBySessionUuid(inserted.sessionUuid);
				assert.strictEqual(afterMismatch?.isSynced, true);
				assert.strictEqual(afterMismatch?.syncedAt, '2026-01-01T10:05:00');

				const installationId = await client.getOrCreateInstallationId();
				const userB = '4a4f5c1d-2b3e-4d5f-8a6b-7c8d9e0f1a2b';
				const userC = '9b9c8d7e-6f5a-4b4c-8d3e-2f1a0b9c8d7e';
				await client.setPullCursor(installationId, DEVICE_ID, 5, '2026-01-01T12:00:00');
				await client.setPullCursor(userB, DEVICE_ID, 2, '2026-01-01T12:00:00');
				assert.strictEqual(await client.getPullCursor(DEVICE_ID), 5);
				assert.strictEqual(await client.getPullCursor(DEVICE_ID, installationId), 5);
				assert.strictEqual(await client.getPullCursor(DEVICE_ID, userB), 2);
				assert.strictEqual(await client.getPullCursor(DEVICE_ID, userC), 0);
			} finally {
				await client.dispose();
			}
		});
	});

	test('should reject malformed synced-mark and pull-cursor parameters at the worker boundary', async () => {
		const validRow = {
			sessionUuid: randomUUID(),
			syncVersion: 1,
			lastModified: '2026-01-01T10:00:00',
		};
		const boundOwner = { kind: 'bound', userId: 'account-a' };
		const badRequests: Array<{ method: string; params: unknown }> = [
			{ method: 'getPullCursor', params: { deviceId: DEVICE_ID, userId: 'bad' } },
			{ method: 'getPullCursor', params: { deviceId: DEVICE_ID, extra: true } },
			{ method: 'getPullCursor', params: { deviceId: 'bad' } },
			{
				method: 'markSyncedIfUnchanged',
				params: { rows: [validRow], owner: { kind: 'unbound' }, syncedAt: '2026-01-01T10:00:00' },
			},
			{
				method: 'markSyncedIfUnchanged',
				params: { rows: [validRow], owner: boundOwner, syncedAt: 'bad' },
			},
			{
				method: 'markSyncedIfUnchanged',
				params: {
					rows: [{ ...validRow, sessionUuid: 'bad' }],
					owner: boundOwner,
					syncedAt: '2026-01-01T10:00:00',
				},
			},
			{
				method: 'markSyncedIfUnchanged',
				params: {
					rows: [{ ...validRow, syncVersion: -1 }],
					owner: boundOwner,
					syncedAt: '2026-01-01T10:00:00',
				},
			},
			{
				method: 'markSyncedIfUnchanged',
				params: {
					rows: [{ ...validRow, lastModified: 'bad' }],
					owner: boundOwner,
					syncedAt: '2026-01-01T10:00:00',
				},
			},
			{
				method: 'markSyncedIfUnchanged',
				params: {
					rows: [{ ...validRow, extra: true }],
					owner: boundOwner,
					syncedAt: '2026-01-01T10:00:00',
				},
			},
			{
				method: 'markSyncedIfUnchanged',
				params: { rows: 'not-array', owner: boundOwner, syncedAt: '2026-01-01T10:00:00' },
			},
			{
				method: 'markSyncedIfUnchanged',
				params: {
					rows: [validRow],
					owner: boundOwner,
					syncedAt: '2026-01-01T10:00:00',
					extra: true,
				},
			},
			{
				method: 'markSyncedIfUnchanged',
				params: {
					rows: [validRow],
					owner: { kind: 'bound', userId: 'account-a', extra: true },
					syncedAt: '2026-01-01T10:00:00',
				},
			},
			{
				method: 'markSyncedIfUnchanged',
				params: {
					rows: Array.from({ length: 1001 }, () => validRow),
					owner: boundOwner,
					syncedAt: '2026-01-01T10:00:00',
				},
			},
		];
		for (let index = 0; index < badRequests.length; index += 1) {
			const id = 500 + index;
			const response = await sendRaw({ id, ...badRequests[index] }, id);
			assert.ok(
				typeof response === 'object' && response !== null && 'ok' in response && response.ok === false,
				`request ${index} should be rejected`,
			);
		}
	});
});
