import * as assert from 'assert';
import { DatabaseSync } from 'node:sqlite';
import { openExistingDatabase } from '../storage/database';
import {
	clearCursor,
	getLastPushAt,
	getLastSyncAt,
	getPullCursor,
	setLastSyncAt,
	setPullCursor,
	setPushAt,
} from '../storage/repositories';
import { createFixtureDatabase, withTempDatabase } from './fixtures';

const DEVICE = 'device-1';
const OTHER_DEVICE = 'device-2';
const USER = 'installation-1';

async function withDatabase(run: (db: DatabaseSync) => void): Promise<void> {
	await withTempDatabase(async (databasePath) => {
		createFixtureDatabase(databasePath);
		const db = openExistingDatabase(databasePath);
		try {
			run(db);
		} finally {
			db.close();
		}
	});
}

suite('Cursor repository', () => {
	test('should return zero when a device has no cursor row', async () => {
		await withDatabase((db) => {
			assert.strictEqual(getPullCursor(db, DEVICE), 0);
		});
	});

	test('should keep the cursor monotonic unless overwrite is requested', async () => {
		await withDatabase((db) => {
			setPullCursor(db, USER, DEVICE, 10, '2026-01-01T10:00:00');
			setPullCursor(db, USER, DEVICE, 5, '2026-01-01T11:00:00');
			assert.strictEqual(getPullCursor(db, DEVICE), 10);
			setPullCursor(db, USER, DEVICE, 5, '2026-01-01T12:00:00', true);
			assert.strictEqual(getPullCursor(db, DEVICE), 5);
		});
	});

	test('should remove stale rows for other users on overwrite', async () => {
		await withDatabase((db) => {
			setPullCursor(db, 'user-a', DEVICE, 20, '2026-01-01T10:00:00');
			setPullCursor(db, 'user-b', DEVICE, 5, '2026-01-01T11:00:00', true);
			assert.strictEqual(getPullCursor(db, DEVICE), 5);
			const rows = db.prepare('SELECT user_id FROM sync_cursor WHERE device_id = ?').all(DEVICE);
			assert.deepStrictEqual(
				rows.map((row) => row['user_id']),
				['user-b'],
			);
		});
	});

	test('should read the highest cursor row for a device across user ids', async () => {
		await withDatabase((db) => {
			setPullCursor(db, 'user-a', DEVICE, 5, '2026-01-01T10:00:00');
			setPullCursor(db, 'user-b', DEVICE, 20, '2026-01-01T10:00:00');
			assert.strictEqual(getPullCursor(db, DEVICE), 20);
			const rows = db.prepare('SELECT user_id FROM sync_cursor WHERE device_id = ?').all(DEVICE);
			assert.strictEqual(rows.length, 2);
		});
	});

	test('should clear only the requested device cursor rows', async () => {
		await withDatabase((db) => {
			setPullCursor(db, USER, DEVICE, 7, '2026-01-01T10:00:00');
			setPullCursor(db, USER, OTHER_DEVICE, 9, '2026-01-01T10:00:00');
			clearCursor(db, DEVICE);
			assert.strictEqual(getPullCursor(db, DEVICE), 0);
			assert.strictEqual(getPullCursor(db, OTHER_DEVICE), 9);
		});
	});

	test('should round-trip push and last-sync timestamps per device', async () => {
		await withDatabase((db) => {
			const pushedAt = '2026-01-01T09:00:00';
			const syncedAt = '2026-01-01T09:05:00';
			assert.strictEqual(getLastPushAt(db, DEVICE), null);
			assert.strictEqual(getLastSyncAt(db, DEVICE), null);
			setPushAt(db, USER, DEVICE, pushedAt);
			setLastSyncAt(db, USER, DEVICE, syncedAt);
			assert.strictEqual(getLastPushAt(db, DEVICE), pushedAt);
			assert.strictEqual(getLastSyncAt(db, DEVICE), syncedAt);
		});
	});

	test('should fall back to last push time when last_sync_at is missing', async () => {
		await withDatabase((db) => {
			setPushAt(db, USER, DEVICE, '2026-01-01T09:00:00');
			assert.strictEqual(getLastSyncAt(db, DEVICE), '2026-01-01T09:00:00');
		});
	});
});
