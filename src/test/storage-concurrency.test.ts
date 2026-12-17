import * as assert from 'assert';
import { spawn } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from '../common/errors';
import { inspectSchema, openCompatibleDatabase, openExistingDatabase } from '../storage/database';
import { getOrCreateInstallationId, insertSession, switchAccount } from '../storage/repositories';
import { createFixtureDatabase, FIXTURE_DDL } from './fixtures';

const OWNER_A = { kind: 'bound', userId: 'account-a' } as const;
const REPOSITORIES_MODULE = join(__dirname, '..', 'storage', 'repositories.js');
const DATABASE_MODULE = join(__dirname, '..', 'storage', 'database.js');

interface HelperHandle {
	readonly locked: Promise<void>;
	readonly done: Promise<void>;
}

/**
 * Real cross-process lock holder. Deterministic fake timers cannot drive a lock in another OS
 * process, so these integration tests deliberately wait on the platform clock.
 */
function startLockHolder(databasePath: string, holdMs: number): HelperHandle {
	const script = `
		const { DatabaseSync } = require('node:sqlite');
		const db = new DatabaseSync(${JSON.stringify(databasePath)});
		db.exec('BEGIN IMMEDIATE');
		db.exec("INSERT INTO app_user(user_id, created_at) VALUES ('holder', '2026-01-01T00:00:00')");
		process.stdout.write('locked\\n');
		setTimeout(() => {
			db.exec('COMMIT');
			db.close();
		}, ${holdMs});
	`;
	const child = spawn(process.execPath, ['-e', script], {
		env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
		stdio: ['ignore', 'pipe', 'pipe'],
	});
	let announce: (() => void) | undefined;
	const locked = new Promise<void>((resolve) => {
		announce = resolve;
	});
	let stdout = '';
	child.stdout.on('data', (chunk: Buffer) => {
		stdout += chunk.toString();
		if (stdout.includes('locked')) {
			announce?.();
		}
	});
	const done = new Promise<void>((resolve, reject) => {
		child.on('exit', (code) => {
			if (code === 0) {
				resolve();
			} else {
				reject(new Error(`lock helper exited with ${code}`));
			}
		});
	});
	return { locked, done };
}

async function withTempDir(run: (directory: string) => Promise<void>): Promise<void> {
	const directory = mkdtempSync(join(tmpdir(), 'ctt-p1-concurrency-'));
	try {
		await run(directory);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

function sampleInput(projectName: string) {
	return {
		projectName,
		language: 'typescript',
		platform: 'darwin',
		ideName: 'VSCode',
		startTime: '2026-01-01T01:00:00',
		endTime: '2026-01-01T02:00:00',
	};
}

suite('Storage concurrency and invariants', () => {
	test('should wait for a cross-process lock and commit after the holder releases it', async () => {
		await withTempDir(async (directory) => {
			const databasePath = join(directory, 'coding_data.db');
			createFixtureDatabase(databasePath);
			const holder = startLockHolder(databasePath, 250);
			await holder.locked;
			const db = openExistingDatabase(databasePath, { busyTimeoutMs: 3000 });
			try {
				const row = insertSession(db, sampleInput('demo'), OWNER_A);
				assert.strictEqual(row.projectName, 'demo');
				const count = db.prepare('SELECT count(*) AS n FROM coding_sessions').get();
				assert.strictEqual(count?.['n'], 1);
			} finally {
				db.close();
				await holder.done;
			}
		});
	});

	test('should surface DATABASE_LOCKED when retries are exhausted', async () => {
		await withTempDir(async (directory) => {
			const databasePath = join(directory, 'coding_data.db');
			createFixtureDatabase(databasePath);
			const holder = startLockHolder(databasePath, 700);
			await holder.locked;
			const db = openExistingDatabase(databasePath, { busyTimeoutMs: 10 });
			try {
				assert.throws(
					() => insertSession(db, sampleInput('demo'), OWNER_A),
					(error: unknown) => error instanceof AppError && error.code === 'DATABASE_LOCKED' && Boolean(error.hint),
				);
			} finally {
				db.close();
				await holder.done;
			}
		});
	});

	test('should converge two processes racing to initialize app_user', async () => {
		await withTempDir(async (directory) => {
			const databasePath = join(directory, 'coding_data.db');
			createFixtureDatabase(databasePath);
			const childScript = `
				const { openExistingDatabase } = require(${JSON.stringify(DATABASE_MODULE)});
				const { getOrCreateInstallationId } = require(${JSON.stringify(REPOSITORIES_MODULE)});
				const db = openExistingDatabase(${JSON.stringify(databasePath)}, { busyTimeoutMs: 3000 });
				process.stdout.write(getOrCreateInstallationId(db));
				db.close();
			`;
			const child = spawn(process.execPath, ['-e', childScript], {
				env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
				stdio: ['ignore', 'pipe', 'pipe'],
			});
			let childOutput = '';
			child.stdout.on('data', (chunk: Buffer) => {
				childOutput += chunk.toString();
			});
			const childDone = new Promise<void>((resolve, reject) => {
				child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`child exited ${code}`))));
			});

			const db = openExistingDatabase(databasePath, { busyTimeoutMs: 3000 });
			let parentId = '';
			try {
				parentId = getOrCreateInstallationId(db);
			} finally {
				db.close();
				await childDone;
			}
			assert.match(parentId, /^[0-9a-f-]{36}$/);
			assert.strictEqual(childOutput, parentId);
			const verify = new DatabaseSync(databasePath);
			try {
				const rows = verify.prepare('SELECT user_id FROM app_user').all();
				assert.strictEqual(rows.length, 1);
			} finally {
				verify.close();
			}
		});
	});

	test('should preserve schema and journal mode after writes and keep connection usable after rollback', async () => {
		await withTempDir(async (directory) => {
			const databasePath = join(directory, 'coding_data.db');
			createFixtureDatabase(databasePath);
			const db = openExistingDatabase(databasePath);
			try {
				const schemaBefore = db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all();
				insertSession(db, sampleInput('demo'), OWNER_A);
				db.exec(`CREATE TRIGGER block_cursor_delete BEFORE DELETE ON sync_cursor
					BEGIN SELECT RAISE(ABORT, 'blocked'); END;`);
				db.prepare(
					"INSERT INTO sync_cursor(user_id, device_id, last_pulled_change_id, updated_at) VALUES ('old', 'device-1', 9, '2026-01-01T05:00:00')",
				).run();
				assert.throws(
					() => switchAccount(db, 'account-a', 'installation-1', 'device-1', '2026-01-01T06:00:00'),
					/blocked/,
				);
				const row = insertSession(db, sampleInput('after-rollback'), OWNER_A);
				assert.strictEqual(row.projectName, 'after-rollback');
				const journal = { ...db.prepare('PRAGMA journal_mode').get() };
				assert.strictEqual(journal['journal_mode'], 'delete');
				const schemaAfter = db
					.prepare(
						"SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'block_cursor_delete' ORDER BY type, name",
					)
					.all();
				assert.deepStrictEqual(schemaAfter, schemaBefore);
				assert.strictEqual(inspectSchema(db).ok, true);
			} finally {
				db.close();
			}
		});
	});

	test('should preserve the original error and connection usability after trigger auto-rollback', async () => {
		await withTempDir(async (directory) => {
			const databasePath = join(directory, 'coding_data.db');
			createFixtureDatabase(databasePath);
			const db = openExistingDatabase(databasePath);
			try {
				db.exec(
					"CREATE TRIGGER block_insert BEFORE INSERT ON coding_sessions BEGIN SELECT RAISE(ROLLBACK, 'blocked insert'); END;",
				);
				assert.throws(() => insertSession(db, sampleInput('blocked'), OWNER_A), /blocked insert/);
				assert.strictEqual(db.isOpen, true);
				db.exec('DROP TRIGGER block_insert');
				const row = insertSession(db, sampleInput('after-auto-rollback'), OWNER_A);
				assert.strictEqual(row.projectName, 'after-auto-rollback');
			} finally {
				db.close();
			}
		});
	});

	test('should reject an old database without modifying it', async () => {
		await withTempDir(async (directory) => {
			const databasePath = join(directory, 'coding_data.db');
			const db = new DatabaseSync(databasePath);
			db.exec(FIXTURE_DDL.replace('owner_user_id TEXT', 'legacy_only TEXT'));
			db.close();
			const beforeDb = new DatabaseSync(databasePath);
			const schemaBefore = beforeDb.prepare('SELECT sql FROM sqlite_master ORDER BY name').all();
			beforeDb.close();
			assert.throws(
				() => openCompatibleDatabase(databasePath),
				(error: unknown) => error instanceof AppError && error.code === 'DATABASE_SCHEMA_UNSUPPORTED',
			);
			const afterDb = new DatabaseSync(databasePath);
			const schemaAfter = afterDb.prepare('SELECT sql FROM sqlite_master ORDER BY name').all();
			afterDb.close();
			assert.deepStrictEqual(schemaAfter, schemaBefore);
		});
	});
});
