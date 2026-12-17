import * as assert from 'assert';
import { spawn } from 'child_process';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from '../common/errors';
import {
	DEFAULT_BUSY_TIMEOUT_MS,
	inspectSchema,
	isSqliteBusyError,
	openCompatibleDatabase,
	openExistingDatabase,
} from '../storage/database';

const FIXTURE_DDL = `
CREATE TABLE IF NOT EXISTS coding_sessions (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	session_uuid TEXT NOT NULL UNIQUE,
	user_id TEXT NOT NULL,
	project_name TEXT NOT NULL,
	language TEXT NOT NULL,
	platform TEXT NOT NULL,
	ide_name TEXT NOT NULL,
	ide_version TEXT,
	start_time TEXT NOT NULL,
	end_time TEXT NOT NULL,
	last_modified TEXT NOT NULL,
	is_deleted INTEGER NOT NULL DEFAULT 0,
	is_synced INTEGER NOT NULL DEFAULT 0,
	synced_at TEXT,
	sync_version INTEGER NOT NULL DEFAULT 0,
	owner_user_id TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_session_uuid ON coding_sessions(session_uuid);
CREATE INDEX IF NOT EXISTS idx_sessions_time_range ON coding_sessions(is_deleted, start_time, end_time);
CREATE INDEX IF NOT EXISTS idx_sessions_min_time ON coding_sessions(is_deleted, start_time);
CREATE INDEX IF NOT EXISTS idx_sessions_sync_state ON coding_sessions(is_synced, last_modified);
CREATE TABLE IF NOT EXISTS app_user (
	user_id TEXT NOT NULL PRIMARY KEY,
	created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_cursor (
	user_id TEXT NOT NULL,
	device_id TEXT NOT NULL,
	last_pulled_change_id INTEGER NOT NULL DEFAULT 0,
	last_push_at TEXT,
	last_sync_at TEXT,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (user_id, device_id)
);
`;

function withTempDatabase(run: (databasePath: string) => Promise<void> | void): Promise<void> {
	const directory = mkdtempSync(join(tmpdir(), 'ctt-database-test-'));
	const databasePath = join(directory, 'coding_data.db');
	return Promise.resolve()
		.then(() => run(databasePath))
		.finally(() => rmSync(directory, { recursive: true, force: true }));
}

function createFixtureDatabase(databasePath: string): void {
	const database = new DatabaseSync(databasePath);
	database.exec(FIXTURE_DDL);
	database.close();
}

/**
 * Spawns a separate process that holds a write transaction for a short, real interval.
 * Deterministic fake timers cannot drive a lock inside another OS process, so this
 * integration test deliberately relies on the platform clock.
 */
function startLockingProcess(databasePath: string): Promise<Promise<void>> {
	return new Promise((resolve, reject) => {
		const script = `
			const { DatabaseSync } = require('node:sqlite');
			const db = new DatabaseSync(${JSON.stringify(databasePath)});
			db.exec('BEGIN IMMEDIATE');
			db.exec("INSERT INTO app_user(user_id, created_at) VALUES ('child', '2026-01-01T00:00:00')");
			process.stdout.write('locked\\n');
			setTimeout(() => {
				db.exec('COMMIT');
				db.close();
				process.stdout.write('committed\\n');
			}, 250);
		`;
		const child = spawn(process.execPath, ['-e', script], {
			env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
			stdio: ['ignore', 'pipe', 'pipe'],
		});
		let stdout = '';
		let stderr = '';
		let announced = false;
		const done = new Promise<void>((confirm, deny) => {
			child.on('exit', (code) => {
				if (code === 0) {
					confirm();
				} else {
					deny(new Error(`lock helper failed (${code}): ${stderr}`));
				}
			});
		});
		child.stderr.on('data', (chunk: Buffer) => {
			stderr += chunk.toString();
		});
		child.stdout.on('data', (chunk: Buffer) => {
			stdout += chunk.toString();
			if (!announced && stdout.includes('locked')) {
				announced = true;
				resolve(done);
			}
		});
		child.on('error', reject);
		child.on('exit', (code) => {
			if (!announced) {
				reject(new Error(`lock helper exited before locking (${code}): ${stderr}`));
			}
		});
	});
}

suite('Shared database helper', () => {
	test('should fail with an actionable error and not create the file when the database is missing', () =>
		withTempDatabase((databasePath) => {
			assert.throws(
				() => openExistingDatabase(databasePath, { readOnly: true }),
				(error: unknown) =>
					error instanceof AppError &&
					error.code === 'DATABASE_NOT_FOUND' &&
					typeof error.hint === 'string' &&
					error.hint.includes('JetBrains'),
			);
			assert.strictEqual(existsSync(databasePath), false);
		}));

	test('should open a compatible fixture database read-only and not mutate its schema', () =>
		withTempDatabase((databasePath) => {
			createFixtureDatabase(databasePath);
			const database = openCompatibleDatabase(databasePath, { readOnly: true });
			try {
				const result = inspectSchema(database);
				assert.strictEqual(result.ok, true);
				assert.deepStrictEqual(result.missingIndexes, []);
				assert.throws(
					() => database.exec("INSERT INTO app_user(user_id, created_at) VALUES ('x', 'y')"),
					/readonly|read-only/i,
				);
			} finally {
				database.close();
			}
		}));

	test('should reject an old schema missing a required column with an actionable error', () =>
		withTempDatabase((databasePath) => {
			const database = new DatabaseSync(databasePath);
			database.exec(`
				CREATE TABLE coding_sessions (
					id INTEGER PRIMARY KEY, session_uuid TEXT, user_id TEXT, project_name TEXT,
					language TEXT, platform TEXT, ide_name TEXT, start_time TEXT, end_time TEXT,
					last_modified TEXT, is_deleted INTEGER, is_synced INTEGER, synced_at TEXT, sync_version INTEGER
				);
				CREATE TABLE app_user (user_id TEXT PRIMARY KEY, created_at TEXT);
				CREATE TABLE sync_cursor (
					user_id TEXT, device_id TEXT, last_pulled_change_id INTEGER, last_push_at TEXT,
					last_sync_at TEXT, updated_at TEXT, PRIMARY KEY (user_id, device_id)
				);
			`);
			database.close();

			assert.throws(
				() => openCompatibleDatabase(databasePath),
				(error: unknown) =>
					error instanceof AppError &&
					error.code === 'DATABASE_SCHEMA_UNSUPPORTED' &&
					error.message.includes('coding_sessions') &&
					error.message.includes('owner_user_id'),
			);
		}));

	test('should classify lock errors from errcode and from message text', () => {
		assert.strictEqual(isSqliteBusyError({ errcode: 5, message: 'other' }), true);
		assert.strictEqual(isSqliteBusyError({ errcode: 6 }), true);
		assert.strictEqual(isSqliteBusyError(new Error('database is locked')), true);
		assert.strictEqual(isSqliteBusyError(new Error('database table is locked')), true);
		assert.strictEqual(isSqliteBusyError(new Error('no such table')), false);
		assert.strictEqual(isSqliteBusyError('database is locked'), false);
	});

	test('should classify lock errors and honor the busy timeout when a lock is held', () =>
		withTempDatabase((databasePath) => {
			createFixtureDatabase(databasePath);
			const writer = new DatabaseSync(databasePath, { timeout: DEFAULT_BUSY_TIMEOUT_MS });
			const contender = openExistingDatabase(databasePath, { busyTimeoutMs: 50 });
			try {
				writer.exec('BEGIN IMMEDIATE');
				writer.exec("INSERT INTO app_user(user_id, created_at) VALUES ('user-1', '2026-01-01T00:00:00')");
				let caught: unknown;
				try {
					contender.exec("INSERT INTO app_user(user_id, created_at) VALUES ('user-2', '2026-01-01T00:00:00')");
				} catch (error) {
					caught = error;
				}
				assert.ok(caught, 'expected a lock error');
				assert.strictEqual(isSqliteBusyError(caught), true);
				writer.exec('ROLLBACK');
			} finally {
				contender.close();
				writer.close();
			}
		}));

	test('should wait through a delete-mode lock held by another process and then succeed', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const done = await startLockingProcess(databasePath);
			const database = openExistingDatabase(databasePath, { busyTimeoutMs: 3000 });
			try {
				database.exec("INSERT INTO app_user(user_id, created_at) VALUES ('parent', '2026-01-01T00:00:00')");
				const rows = database.prepare('SELECT user_id FROM app_user ORDER BY user_id').all();
				assert.strictEqual(rows.length, 2);
				const journal = { ...database.prepare('PRAGMA journal_mode').get() };
				assert.deepStrictEqual(journal, { journal_mode: 'delete' });
			} finally {
				database.close();
				await done;
			}
		});
	});
});
