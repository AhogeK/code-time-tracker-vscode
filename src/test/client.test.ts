import * as assert from 'assert';
import { existsSync } from 'fs';
import { join } from 'path';
import { StorageClient } from '../storage/client';
import { createFixtureDatabase, withTempDatabase } from './fixtures';

const WORKER_SCRIPT = join(__dirname, '..', '..', 'dist', 'storage-worker.js');

suite('Storage client', () => {
	test('should initialize a worker against an existing fixture and dispose cleanly', async () => {
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const client = new StorageClient(WORKER_SCRIPT, databasePath);
			await client.initialize();
			assert.strictEqual(existsSync(databasePath), true);
			await client.dispose();
		});
	});
});
