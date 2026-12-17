import { rmSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { DatabaseSync } from 'node:sqlite';

/** Exact plugin DDL used only by tests; production code never creates schema. */
export const FIXTURE_DDL = `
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

export function createFixtureDatabase(databasePath: string): void {
	const database = new DatabaseSync(databasePath);
	database.exec(FIXTURE_DDL);
	database.close();
}

export async function withTempDatabase(run: (databasePath: string) => Promise<void>): Promise<void> {
	const directory = mkdtempSync(join(tmpdir(), 'ctt-p1-storage-'));
	try {
		await run(join(directory, 'coding_data.db'));
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}
