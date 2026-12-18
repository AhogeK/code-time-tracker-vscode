import * as assert from 'assert';
import { join } from 'path';
import { performance } from 'perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { StorageClient } from '../storage/client';
import type { OwnerScope } from '../storage/models';
import { openExistingDatabase } from '../storage/database';
import {
	buildSessionFactsForStatsStatement,
	listSessionFactsForStats,
} from '../storage/repositories';
import { parseLocalDateTime } from '../stats/time-range';
import { createFixtureDatabase, withTempDatabase } from './fixtures';

const ROW_COUNT = 100_000;
const OWNER_A: OwnerScope = { kind: 'bound', userId: 'account-a' };
const UNBOUND: OwnerScope = { kind: 'unbound' };
const WORKER_SCRIPT = join(__dirname, '..', '..', 'dist', 'storage-worker.js');
const NOW = '2025-06-01T12:00:00';

function addSeconds(baseIso: string, seconds: number): string {
	const date = new Date(`${baseIso}Z`);
	date.setUTCSeconds(date.getUTCSeconds() + seconds);
	const pad = (value: number): string => String(value).padStart(2, '0');
	return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function median(values: readonly number[]): number {
	const sorted = [...values].sort((left, right) => left - right);
	return sorted[Math.floor(sorted.length / 2)];
}

function p95(values: readonly number[]): number {
	const sorted = [...values].sort((left, right) => left - right);
	return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
}

function explain(db: DatabaseSync, owner: OwnerScope): string {
	const statement = buildSessionFactsForStatsStatement(owner);
	const rows = db.prepare(`EXPLAIN QUERY PLAN ${statement.sql}`).all(...statement.params);
	return rows
		.map((row) => {
			if (typeof row === 'object' && row !== null && 'detail' in row && typeof row.detail === 'string') {
				return row.detail;
			}
			return '';
		})
		.join(' | ');
}

suite('Statistics performance baseline', () => {
	test('should compute a full snapshot for 100k rows through the worker within a bounded time', async function () {
		this.timeout(120_000);
		await withTempDatabase(async (databasePath) => {
			createFixtureDatabase(databasePath);
			const db = openExistingDatabase(databasePath);
			const base = '2025-01-01T00:00:00';
			try {
				db.exec('BEGIN');
				const insert = db.prepare(
					`INSERT INTO coding_sessions(
						session_uuid, user_id, project_name, language, platform, ide_name, ide_version,
						start_time, end_time, last_modified, is_deleted, is_synced, synced_at, sync_version, owner_user_id
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, 0, ?)`,
				);
				const languages = ['typescript', 'TypeScript', 'kotlin', 'KOTLIN', 'plaintext', 'python', 'markdown'];
				for (let index = 0; index < ROW_COUNT; index += 1) {
					const start = addSeconds(base, index * 30);
					const end = addSeconds(base, index * 30 + 20);
					const ownerUserId =
						index % 3 === 0 ? null : index % 3 === 1 ? 'account-a' : 'account-b';
					insert.run(
						`00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`,
						'installation-1',
						`project-${index % 50}`,
						languages[index % languages.length],
						'darwin',
						'VSCode',
						'1.151.0',
						start,
						end,
						end,
						ownerUserId,
					);
				}
				db.exec('COMMIT');

				console.log(`PLAN bound: ${explain(db, OWNER_A)}`);
				console.log(`PLAN unbound: ${explain(db, UNBOUND)}`);
				const factsStart = performance.now();
				const facts = listSessionFactsForStats(db, OWNER_A);
				const factsMs = performance.now() - factsStart;
				assert.strictEqual(facts.length, 66_667);
				console.log(`FACTS bound projection: ${factsMs.toFixed(1)} ms for ${facts.length} rows`);
			} finally {
				if (db.isOpen) {
					db.close();
				}
			}

			const nowMs = parseLocalDateTime(NOW);
			if (nowMs === null) {
				throw new Error('invalid fixture now');
			}
			const client = new StorageClient(WORKER_SCRIPT, databasePath);
			await client.initialize();
			try {
				const samples: number[] = [];
				for (let run = 0; run < 5; run += 1) {
					const started = performance.now();
					const snapshot = await client.computeStatsSnapshot(OWNER_A, nowMs);
					samples.push(performance.now() - started);
					assert.strictEqual(snapshot.summary.total, 66_667 * 20);
					assert.strictEqual(snapshot.projects.length, 50);
					assert.strictEqual(snapshot.hourly.hours.length, 24);
					assert.strictEqual(
						snapshot.timeOfDay.reduce((sum, entry) => sum + entry.seconds, 0),
						snapshot.summary.total,
					);
					assert.ok(snapshot.languages.some((entry) => entry.name === 'TypeScript'));
					assert.ok(snapshot.languages.some((entry) => entry.name === 'Kotlin'));
					assert.ok(
						samples[samples.length - 1] < 5000,
						`snapshot RPC took ${samples[samples.length - 1].toFixed(1)} ms`,
					);
				}
				console.log(
					`SNAPSHOT 100k rows: median=${median(samples).toFixed(1)}ms p95=${p95(samples).toFixed(1)}ms samples=${samples.map((value) => value.toFixed(1)).join(',')}`,
				);
			} finally {
				await client.dispose();
			}
		});
	});
});
