import * as assert from 'assert';
import { performance } from 'perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { openExistingDatabase } from '../storage/database';
import {
	buildDirtyStatement,
	buildTimeRangeStatement,
	listByTimeRange,
	listDirty,
} from '../storage/repositories';
import { createFixtureDatabase, withTempDatabase } from './fixtures';

const ROW_COUNT = 100_000;
const OWNER = { kind: 'bound', userId: 'account-a' } as const;

function median(values: readonly number[]): number {
	const sorted = [...values].sort((left, right) => left - right);
	return sorted[Math.floor(sorted.length / 2)];
}

function addSeconds(baseIso: string, seconds: number): string {
	const date = new Date(`${baseIso}Z`);
	date.setUTCSeconds(date.getUTCSeconds() + seconds);
	const pad = (value: number): string => String(value).padStart(2, '0');
	return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function planDetails(db: DatabaseSync, sql: string, params: readonly string[]): readonly string[] {
	return db
		.prepare(`EXPLAIN QUERY PLAN ${sql}`)
		.all(...params)
		.map((row) => {
			if (typeof row === 'object' && row !== null && 'detail' in row && typeof row.detail === 'string') {
				return row.detail;
			}
			return '';
		});
}

suite('Storage performance baseline', () => {
	test('should query 100k sessions through the time-range and dirty indexes within seconds', async function () {
		this.timeout(15_000);
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const db = openExistingDatabase(databasePath);
			try {
				db.exec('BEGIN');
				const insert = db.prepare(
					`INSERT INTO coding_sessions(
						session_uuid, user_id, project_name, language, platform, ide_name, ide_version,
						start_time, end_time, last_modified, is_deleted, is_synced, synced_at, sync_version, owner_user_id
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?)`,
				);
				const base = '2025-01-01T00:00:00';
				for (let index = 0; index < ROW_COUNT; index++) {
					const start = addSeconds(base, index * 30);
					const end = addSeconds(base, index * 30 + 20);
					const ownerUserId = index % 3 === 0 ? null : index % 3 === 1 ? 'account-a' : 'account-b';
					insert.run(
						`00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`,
						'installation-1',
						`project-${index % 50}`,
						index % 2 === 0 ? 'typescript' : 'kotlin',
						'darwin',
						'VSCode',
						'1.151.0',
						start,
						end,
						end,
						index % 2,
						index % 2 === 0 ? end : null,
						ownerUserId,
					);
				}
				db.exec('COMMIT');

				const startBound = addSeconds(base, 10_000 * 30);
				const endBound = addSeconds(base, 10_120 * 30);
				const rangeTimes: number[] = [];
				for (let run = 0; run < 3; run++) {
					const started = performance.now();
					const rows = listByTimeRange(db, startBound, endBound, OWNER);
					rangeTimes.push(performance.now() - started);
					assert.ok(rows.length > 0);
				}
				const dirtyTimes: number[] = [];
				for (let run = 0; run < 3; run++) {
					const started = performance.now();
					const rows = listDirty(db, OWNER);
					dirtyTimes.push(performance.now() - started);
					assert.ok(rows.length > 0);
				}

				const rangeStatement = buildTimeRangeStatement(startBound, endBound, OWNER);
				const dirtyStatement = buildDirtyStatement(OWNER);
				const timeRangePlan = planDetails(db, rangeStatement.sql, rangeStatement.params);
				const dirtyQueryPlan = planDetails(db, dirtyStatement.sql, dirtyStatement.params);
				assert.ok(
					timeRangePlan.some(
						(line) => line.includes('idx_sessions_time_range') || line.includes('idx_sessions_min_time'),
					),
				);
				assert.ok(dirtyQueryPlan.some((line) => line.includes('idx_sessions_sync_state')));
				assert.ok(median(rangeTimes) < 5000);
				assert.ok(median(dirtyTimes) < 5000);
			} finally {
				db.close();
			}
		});
	});
});
