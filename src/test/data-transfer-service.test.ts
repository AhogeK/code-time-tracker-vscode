import * as assert from 'assert';
import { spawnSync } from 'child_process';
import { randomUUID } from 'crypto';
import {
	existsSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join, sep } from 'path';
import { AppError } from '../common/errors';
import { DataTransferError } from '../import-export/errors';
import {
	MAX_TRANSFER_SESSIONS,
	createExportData,
	parseExportDataText,
	serializeExportData,
	type ExportSession,
} from '../import-export/format';
import {
	createDataTransferService,
	databaseProtectionPaths,
	type DataTransferStorageClient,
} from '../import-export/service';
import { createWorkerTransferRunner } from '../import-export/worker-client';
import type { CodingSessionRecord, ImportSessionInput, OwnerScope } from '../storage/models';
import { StorageClient } from '../storage/client';
import { createFixtureDatabase, withTempDatabase } from './fixtures';

const WORKER_SCRIPT = join(__dirname, '..', '..', 'dist', 'data-transfer-worker.js');
const STORAGE_WORKER_SCRIPT = join(__dirname, '..', '..', 'dist', 'storage-worker.js');
const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';

function record(sessionUuid: string, overrides: Partial<CodingSessionRecord> = {}): CodingSessionRecord {
	return {
		sessionUuid,
		userId: 'legacy-installation',
		projectName: 'demo',
		language: 'typescript',
		platform: 'macOS',
		ideName: 'IntelliJ IDEA',
		ideVersion: '2026.1',
		startTime: '2026-01-01T09:00:00',
		endTime: '2026-01-01T10:00:00',
		lastModified: '2026-01-01T10:00:00',
		isDeleted: false,
		isSynced: false,
		syncedAt: null,
		syncVersion: 0,
		ownerUserId: null,
		...overrides,
	};
}

function exportSession(sessionUuid: string, overrides: Partial<ExportSession> = {}): ExportSession {
	return {
		sessionUuid,
		userId: 'legacy-installation',
		projectName: 'demo',
		language: 'typescript',
		platform: 'macOS',
		ideName: 'IntelliJ IDEA',
		ideVersion: '2026.1',
		startTime: '2026-01-01T09:00:00',
		endTime: '2026-01-01T10:00:00',
		lastModified: '2026-01-01T10:00:00',
		...overrides,
	};
}

interface FakeClientOptions {
	readonly initializeError?: unknown;
	readonly listError?: unknown;
	readonly listRecords?: () => void;
	readonly rows?: readonly CodingSessionRecord[];
	readonly importErrorOnCall?: number;
}

class FakeClient implements DataTransferStorageClient {
	initializeCalls = 0;
	listCalls: Array<{ startTime?: string; endTime?: string; limit?: number }> = [];
	importCalls: Array<{ records: readonly ImportSessionInput[]; owner: OwnerScope }> = [];
	readonly rows: readonly CodingSessionRecord[];
	readonly imported = new Set<string>();
	private readonly importErrorOnCall: number | undefined;

	constructor(private readonly options: FakeClientOptions = {}) {
		this.rows = options.rows ?? [];
		this.importErrorOnCall = options.importErrorOnCall;
	}

	async initialize(): Promise<void> {
		this.initializeCalls += 1;
		if (this.options.initializeError !== undefined) {
			throw this.options.initializeError;
		}
	}

	async listSessionsForExport(
		startTime?: string,
		endTime?: string,
		limit?: number,
	): Promise<readonly CodingSessionRecord[]> {
		this.listCalls.push({ startTime, endTime, limit });
		this.options.listRecords?.();
		if (this.options.listError !== undefined) {
			throw this.options.listError;
		}
		return this.rows;
	}

	async importSessions(
		records: readonly ImportSessionInput[],
		owner: OwnerScope,
	): Promise<{ inserted: number; skipped: number }> {
		this.importCalls.push({ records, owner });
		if (this.importErrorOnCall !== undefined && this.importCalls.length === this.importErrorOnCall) {
			throw new AppError({ code: 'DATABASE_LOCKED', message: 'locked during fake import' });
		}
		let inserted = 0;
		let skipped = 0;
		for (const session of records) {
			const key = session.sessionUuid.toLowerCase();
			if (this.imported.has(key)) {
				skipped += 1;
			} else {
				this.imported.add(key);
				inserted += 1;
			}
		}
		return { inserted, skipped };
	}
}

function withTempDirectory(run: (directory: string) => Promise<void>): Promise<void> {
	const directory = mkdtempSync(join(tmpdir(), 'ctt-p5-transfer-'));
	return run(directory).finally(() => {
		rmSync(directory, { recursive: true, force: true });
	});
}

function writeExportFile(
	directory: string,
	name: string,
	sessions: readonly ExportSession[],
): string {
	const data = createExportData(
		sessions.map((session) => record(session.sessionUuid, session)),
		new Date(2026, 0, 1, 12, 0, 0),
	);
	const path = join(directory, name);
	writeFileSync(path, serializeExportData(data), 'utf8');
	return path;
}

suite('Data transfer service', () => {
	test('should export through a bounded worker, write atomically and leave no temp files', async () => {
		await withTempDirectory(async (directory) => {
			const client = new FakeClient({ rows: [record(UUID_A), record(UUID_B, { ideVersion: null })] });
			const logs: string[] = [];
			const logger = {
				info: (message: string) => logs.push(message),
				warn: (_message: string, _error?: unknown) => undefined,
			};
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				logger,
				now: () => new Date(2026, 0, 1, 12, 0, 0),
				protectedPaths: [],
			});
			const target = join(directory, 'export.json');
			const result = await service.exportToFile(target);
			assert.deepStrictEqual(result, { exported: 2 });
			assert.strictEqual(client.initializeCalls, 1);
			assert.deepStrictEqual(client.listCalls, [{ startTime: undefined, endTime: undefined, limit: MAX_TRANSFER_SESSIONS + 1 }]);
			const parsed = JSON.parse(readFileSync(target, 'utf8')) as {
				exportVersion: string;
				exportTime: string;
				totalSessions: number;
				sessions: Array<Record<string, unknown>>;
			};
			assert.strictEqual(parsed.exportVersion, '1.0');
			assert.strictEqual(parsed.exportTime, '2026-01-01T12:00:00');
			assert.strictEqual(parsed.totalSessions, 2);
			assert.strictEqual(parsed.sessions[0].language, 'typescript');
			assert.strictEqual('ideVersion' in parsed.sessions[1], false);
			assert.deepStrictEqual(readdirSync(directory), ['export.json']);
			assert.deepStrictEqual(logs, ['Exported 2 sessions.']);
		});
	});

	test('should validate export ranges before calling storage', async () => {
		await withTempDirectory(async (directory) => {
			const client = new FakeClient();
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: [],
			});
			for (const range of [
				{ startTime: 'not-a-time' },
				{ endTime: '2026-02-30T00:00:00' },
				{ startTime: '2026-01-02T00:00:00', endTime: '2026-01-01T00:00:00' },
				{ startTime: '2026-01-01T00:00:00', endTime: '2026-01-01T00:00:00' },
			]) {
				const target = join(directory, 'should-not-exist.json');
				await assert.rejects(
					() => service.exportToFile(target, range),
					(error: unknown) => error instanceof DataTransferError && error.code === 'EXPORT_FAILED',
				);
				assert.strictEqual(existsSync(target), false);
			}
			assert.strictEqual(client.initializeCalls, 0);
			assert.strictEqual(client.listCalls.length, 0);
			assert.deepStrictEqual(readdirSync(directory), []);
		});
	});

	test('should forward normalized range bounds and a bounded limit to storage', async () => {
		await withTempDirectory(async (directory) => {
			const client = new FakeClient();
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: [],
			});
			await service.exportToFile(join(directory, 'out.json'), {
				startTime: '2026-01-01T05:00',
				endTime: '2026-01-02T05:00:00.123',
			});
			assert.deepStrictEqual(client.listCalls, [
				{
					startTime: '2026-01-01T05:00:00',
					endTime: '2026-01-02T05:00:00',
					limit: MAX_TRANSFER_SESSIONS + 1,
				},
			]);
		});
	});

	test('should reject protected active database, sidecars, symlinks and hardlinks', async () => {
		await withTempDirectory(async (directory) => {
			const databasePath = join(directory, 'active-override.db');
			writeFileSync(databasePath, 'keep-db', 'utf8');
			const journal = `${databasePath}-journal`;
			writeFileSync(journal, 'keep-journal', 'utf8');
			const symlink = join(directory, 'db-link.json');
			symlinkSync(databasePath, symlink);
			const hardlink = join(directory, 'db-hardlink.json');
			linkSync(databasePath, hardlink);
			const client = new FakeClient();
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: databaseProtectionPaths(databasePath),
			});
			for (const target of [databasePath, journal, symlink, hardlink]) {
				await assert.rejects(
					() => service.exportToFile(target),
					(error: unknown) => error instanceof DataTransferError && error.code === 'EXPORT_FAILED',
				);
			}
			assert.strictEqual(readFileSync(databasePath, 'utf8'), 'keep-db');
			assert.strictEqual(readFileSync(journal, 'utf8'), 'keep-journal');
			assert.strictEqual(client.initializeCalls, 0);
			assert.ok(readdirSync(directory).every((name) => !name.endsWith('.tmp')));
		});
	});

	test('should reject exports over the symmetric row or byte limits without creating files', async () => {
		await withTempDirectory(async (directory) => {
			const client = new FakeClient({ rows: [record(UUID_A), record(UUID_B)] });
			const runner = createWorkerTransferRunner(WORKER_SCRIPT);
			const rowLimited = createDataTransferService(client, runner, {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: [],
				limits: { maxSessions: 1 },
			});
			await assert.rejects(
				() => rowLimited.exportToFile(join(directory, 'too-many.json')),
				(error: unknown) => error instanceof DataTransferError && error.code === 'EXPORT_FAILED',
			);
			const byteLimited = createDataTransferService(client, runner, {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: [],
				limits: { maxBytes: 20 },
			});
			await assert.rejects(
				() => byteLimited.exportToFile(join(directory, 'too-large.json')),
				(error: unknown) =>
					error instanceof DataTransferError &&
					error.code === 'EXPORT_FAILED' &&
					/too large/i.test(error.message),
			);
			assert.deepStrictEqual(readdirSync(directory), []);
		});
	});

	test('should preserve an existing target when the export query fails', async () => {
		await withTempDirectory(async (directory) => {
			const target = join(directory, 'existing.json');
			writeFileSync(target, 'preserve-me', 'utf8');
			const client = new FakeClient({
				listError: new AppError({ code: 'DATABASE_ERROR', message: 'query failed with /private/path' }),
			});
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: [],
			});
			await assert.rejects(
				() => service.exportToFile(target),
				(error: unknown) => error instanceof AppError && error.code === 'DATABASE_ERROR',
			);
			assert.strictEqual(readFileSync(target, 'utf8'), 'preserve-me');
			assert.deepStrictEqual(readdirSync(directory), ['existing.json']);
		});
	});

	test('should reject protected aliases, absent sidecars, case variants and symlink-dotdot parents', async () => {
		await withTempDirectory(async (directory) => {
			const dbDirectory = join(directory, 'db-real');
			mkdirSync(dbDirectory);
			const databasePath = join(dbDirectory, 'coding_data.db');
			writeFileSync(databasePath, 'keep-db', 'utf8');
			const walPath = `${databasePath}-wal`;
			writeFileSync(walPath, 'keep-wal', 'utf8');
			const nested = join(dbDirectory, 'nested');
			mkdirSync(nested);
			const alias = join(directory, 'alias');
			symlinkSync(dbDirectory, alias);
			const nestedAlias = join(directory, 'nested-alias');
			symlinkSync(nested, nestedAlias);
			const sideLink = join(directory, 'side-link.json');
			symlinkSync(walPath, sideLink);
			const sideHard = join(directory, 'side-hard.json');
			linkSync(walPath, sideHard);

			const client = new FakeClient();
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: databaseProtectionPaths(databasePath),
			});
			const targets = [
				databasePath,
				walPath,
				`${alias}${sep}coding_data.db-shm`,
				sideLink,
				sideHard,
				`${nestedAlias}${sep}..${sep}coding_data.db-journal`,
			];
			if (process.platform === 'darwin' || process.platform === 'win32') {
				targets.push(join(dbDirectory, 'CODING_DATA.DB-JOURNAL'));
			}
			for (const target of targets) {
				await assert.rejects(
					() => service.exportToFile(target),
					(error: unknown) => error instanceof DataTransferError && error.code === 'EXPORT_FAILED',
				);
			}
			assert.strictEqual(readFileSync(databasePath, 'utf8'), 'keep-db');
			assert.strictEqual(readFileSync(walPath, 'utf8'), 'keep-wal');
			assert.strictEqual(client.initializeCalls, 0);
			assert.ok(readdirSync(directory).every((name) => !name.endsWith('.tmp')));
		});
	});

	test('should write to the original canonical parent when a symlink parent is swapped mid-export', async () => {
		await withTempDirectory(async (directory) => {
			const stableDirectory = join(directory, 'stable');
			mkdirSync(stableDirectory);
			const databaseDirectory = join(directory, 'db');
			mkdirSync(databaseDirectory);
			const databasePath = join(databaseDirectory, 'coding_data.db');
			writeFileSync(databasePath, 'keep-db', 'utf8');
			const swapLink = join(directory, 'swap');
			symlinkSync(stableDirectory, swapLink);
			const client = new FakeClient({
				rows: [record(UUID_A)],
				listRecords: () => {
					unlinkSync(swapLink);
					symlinkSync(databaseDirectory, swapLink);
				},
			});
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: databaseProtectionPaths(databasePath),
			});
			const target = join(swapLink, 'coding_data.db');
			await service.exportToFile(target);
			assert.strictEqual(readFileSync(databasePath, 'utf8'), 'keep-db');
			const written = parseExportDataText(readFileSync(join(stableDirectory, 'coding_data.db'), 'utf8'));
			assert.strictEqual(written.sessions[0].sessionUuid, UUID_A);
			assert.strictEqual(existsSync(join(databaseDirectory, 'coding_data.db.tmp')), false);
		});
	});

	test('should reject FIFO inputs without blocking', async () => {
		if (process.platform === 'win32') {
			return;
		}
		await withTempDirectory(async (directory) => {
			const fifoPath = join(directory, 'input.fifo');
			const result = spawnSync('mkfifo', [fifoPath]);
			if (result.status !== 0) {
				return;
			}
			const client = new FakeClient();
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: [],
			});
			await assert.rejects(
				() => service.importFromFile(fifoPath),
				(error: unknown) =>
					error instanceof DataTransferError &&
					error.code === 'IMPORT_INVALID' &&
					error.message === 'The selected file is not a regular file.',
			);
			assert.strictEqual(client.initializeCalls, 0);
		});
	});

	test('should clean temp files and preserve an existing directory on write failure', async () => {
		await withTempDirectory(async (directory) => {
			const target = join(directory, 'as-directory');
			mkdirSync(target);
			const client = new FakeClient({ rows: [record(UUID_A)] });
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: [],
			});
			await assert.rejects(
				() => service.exportToFile(target),
				(error: unknown) => error instanceof DataTransferError && error.code === 'EXPORT_FAILED',
			);
			assert.deepStrictEqual(readdirSync(directory), ['as-directory']);
		});
	});

	test('should propagate plain storage errors while hiding raw causes', async () => {
		await withTempDirectory(async (directory) => {
			const storageError = new AppError({ code: 'DATABASE_NOT_FOUND', message: 'Missing shared database.' });
			const client = new FakeClient({ listError: storageError });
			const warnings: unknown[] = [];
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: [],
				logger: { info: () => undefined, warn: (_message, error) => warnings.push(error) },
			});
			await assert.rejects(
				() => service.exportToFile(join(directory, 'out.json')),
				(error: unknown) => error === storageError,
			);
			assert.strictEqual((warnings[0] as AppError).code, 'DATABASE_NOT_FOUND');
		});
	});

	test('should import valid files in 1000-row chunks, aggregate dedupe and honor owner scope', async () => {
		await withTempDirectory(async (directory) => {
			const sessions = Array.from({ length: 1001 }, (_, index) =>
				exportSession(
					index === 0 ? UUID_A : randomUUID(),
					index === 0
						? { startTime: '2026-01-01T09:00', endTime: '2026-01-01T10:00' }
						: { startTime: `2026-01-01T09:${String(index % 60).padStart(2, '0')}:00`, endTime: `2026-01-01T10:${String(index % 60).padStart(2, '0')}:00` },
				),
			);
			const file = writeExportFile(directory, 'large.json', sessions);
			const client = new FakeClient();
			const owner: OwnerScope = { kind: 'bound', userId: 'account-a' };
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => owner,
				protectedPaths: [],
			});
			const result = await service.importFromFile(file);
			assert.deepStrictEqual(result, { total: 1001, imported: 1001, skipped: 0, failed: 0 });
			assert.deepStrictEqual(client.importCalls.map((call) => call.records.length), [1000, 1]);
			assert.ok(client.importCalls.every((call) => call.owner === owner));
			assert.strictEqual(client.importCalls[0].records[0].startTime, '2026-01-01T09:00:00');
			const again = await service.importFromFile(file);
			assert.deepStrictEqual(again, { total: 1001, imported: 0, skipped: 1001, failed: 0 });
		});
	});

	test('should report committed counts on a partial chunk failure and remain idempotently retryable', async () => {
		await withTempDirectory(async (directory) => {
			const sessions = Array.from({ length: 1001 }, (_, index) =>
				exportSession(randomUUID(), {
					startTime: `2026-01-01T09:${String(index % 60).padStart(2, '0')}:00`,
					endTime: `2026-01-01T10:${String(index % 60).padStart(2, '0')}:00`,
				}),
			);
			const file = writeExportFile(directory, 'partial.json', sessions);
			const client = new FakeClient({ importErrorOnCall: 2 });
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: [],
			});
			await assert.rejects(
				() => service.importFromFile(file),
				(error: unknown) =>
					error instanceof DataTransferError &&
					error.code === 'DATABASE_LOCKED' &&
					error.imported === 1000 &&
					error.message === 'Import stopped after importing 1000 of 1001 sessions. Retry to continue.',
			);
			const retry = await service.importFromFile(file);
			assert.deepStrictEqual(retry, { total: 1001, imported: 1, skipped: 1000, failed: 0 });
		});
	});

	test('should leave storage untouched for invalid, unreadable, special or oversized files', async () => {
		await withTempDirectory(async (directory) => {
			const client = new FakeClient();
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: [],
				limits: { maxBytes: 200 },
			});
			const invalidJson = join(directory, 'bad.json');
			writeFileSync(invalidJson, '{"secret":"sensitive-value"', 'utf8');
			const invalidUtf8 = join(directory, 'utf8.json');
			writeFileSync(invalidUtf8, Buffer.from([0xff, 0xfe, 0xfd]));
			const oversized = join(directory, 'large.json');
			writeFileSync(oversized, ' '.repeat(201), 'utf8');
			const invalidRow = join(directory, 'row.json');
			const invalidData = JSON.parse(
				serializeExportData(createExportData([record(UUID_A)])),
			) as { sessions: Array<Record<string, unknown>> };
			invalidData.sessions[0].startTime = 'bad';
			writeFileSync(invalidRow, JSON.stringify(invalidData), 'utf8');
			const directoryInput = join(directory, 'folder');
			mkdirSync(directoryInput);
			for (const source of [invalidJson, invalidUtf8, oversized, invalidRow, directoryInput, join(directory, 'missing.json')]) {
				await assert.rejects(
					() => service.importFromFile(source),
					(error: unknown) =>
						error instanceof DataTransferError &&
						error.code === 'IMPORT_INVALID' &&
						!error.message.includes('sensitive-value') &&
						!error.message.includes(directory),
				);
			}
			assert.strictEqual(client.initializeCalls, 0);
			assert.strictEqual(client.importCalls.length, 0);
		});
	});

	test('should accept a UTF-8 BOM import and reject invalid UTF-8', async () => {
		await withTempDirectory(async (directory) => {
			const data = createExportData([record(UUID_A)], new Date(2026, 0, 1, 12, 0, 0));
			const good = join(directory, 'bom.json');
			writeFileSync(good, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(serializeExportData(data), 'utf8')]));
			const client = new FakeClient();
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: [],
			});
			const result = await service.importFromFile(good);
			assert.deepStrictEqual(result, { total: 1, imported: 1, skipped: 0, failed: 0 });
			const bad = join(directory, 'bad-utf8.json');
			writeFileSync(bad, Buffer.from([0x7b, 0xff, 0x7d]));
			await assert.rejects(
				() => service.importFromFile(bad),
				(error: unknown) => error instanceof DataTransferError && error.code === 'IMPORT_INVALID',
			);
		});
	});

	test('should log only counts and never paths or file content', async () => {
		await withTempDirectory(async (directory) => {
			const logs: string[] = [];
			const logger = {
				info: (message: string) => logs.push(message),
				warn: (message: string, error?: unknown) => logs.push(`${message} ${error instanceof Error ? error.message : ''}`),
			};
			const client = new FakeClient();
			const service = createDataTransferService(client, createWorkerTransferRunner(WORKER_SCRIPT), {
				owner: () => ({ kind: 'unbound' }),
				protectedPaths: [],
				logger,
			});
			const bad = join(directory, 'sensitive-name.json');
			writeFileSync(bad, '{"secret":"sensitive-value"', 'utf8');
			await assert.rejects(() => service.importFromFile(bad));
			const combined = logs.join('\n');
			assert.ok(!combined.includes(directory));
			assert.ok(!combined.includes('sensitive-name'));
			assert.ok(!combined.includes('sensitive-value'));
		});
	});

	test('should round-trip through real StorageClient and preserve dirty/owner fields and raw language', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const sourceClient = new StorageClient(STORAGE_WORKER_SCRIPT, databasePath);
			await sourceClient.initialize();
			try {
				const inserted = await sourceClient.insertSession(
					{
						projectName: 'demo-project',
						language: 'plaintext',
						platform: 'macOS',
						ideName: 'VSCode',
						ideVersion: '1.151.0',
						startTime: '2026-01-01T09:00:00',
						endTime: '2026-01-01T10:00:00',
					},
					{ kind: 'unbound' },
				);
				const service = createDataTransferService(
					sourceClient,
					createWorkerTransferRunner(WORKER_SCRIPT),
					{ owner: () => ({ kind: 'unbound' }), protectedPaths: [] },
				);
				const path = join(tmpdir(), `ctt-p5-roundtrip-${randomUUID()}.json`);
				try {
					const exported = await service.exportToFile(path);
					assert.strictEqual(exported.exported, 1);
					const parsed = parseExportDataText(readFileSync(path, 'utf8'));
					assert.strictEqual(parsed.sessions[0].sessionUuid, inserted.sessionUuid);
					assert.strictEqual(parsed.sessions[0].language, 'plaintext');
					const targetPath = `${databasePath}.target.db`;
					createFixtureDatabase(targetPath);
					const targetClient = new StorageClient(STORAGE_WORKER_SCRIPT, targetPath);
					await targetClient.initialize();
					try {
						const owner: OwnerScope = { kind: 'bound', userId: 'account-a' };
						const targetService = createDataTransferService(
							targetClient,
							createWorkerTransferRunner(WORKER_SCRIPT),
							{ owner: () => owner, protectedPaths: [] },
						);
						const imported = await targetService.importFromFile(path);
						assert.deepStrictEqual(imported, { total: 1, imported: 1, skipped: 0, failed: 0 });
						const stored = await targetClient.findBySessionUuidForOwner(inserted.sessionUuid, owner);
						assert.ok(stored);
						assert.strictEqual(stored?.language, 'plaintext');
						assert.strictEqual(stored?.userId, inserted.userId);
						assert.strictEqual(stored?.isSynced, false);
						assert.strictEqual(stored?.isDeleted, false);
						assert.strictEqual(stored?.ownerUserId, 'account-a');
						const duplicate = await targetService.importFromFile(path);
						assert.deepStrictEqual(duplicate, { total: 1, imported: 0, skipped: 1, failed: 0 });
					} finally {
						await targetClient.dispose();
					}
				} finally {
					rmSync(path, { force: true });
				}
			} finally {
				await sourceClient.dispose();
			}
		});
	});
});
