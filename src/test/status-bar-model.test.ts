import * as assert from 'assert';
import { spawnSync } from 'child_process';
import { resolve } from 'path';
import type { SummaryStats } from '../stats/models';
import { escapeMarkdownInline } from '../common/duration';
import {
	STATUS_BAR_LOADING_TEXT,
	STATUS_BAR_UNAVAILABLE_TEXT,
	buildStatusBarContent,
	buildUnavailableStatus,
	liveSeconds,
	nextBoundaryEpochMs,
	settingsUpdateTarget,
} from '../ui/status-bar-model';

const SUMMARY: SummaryStats = {
	today: 61,
	dailyAverage: 3600,
	thisWeek: 123 * 3600 + 5 * 60 + 7,
	thisMonth: 10,
	thisYear: 20,
	total: 30,
};

suite('Status bar model', () => {
	test('should label and format every status bar period', () => {
		assert.strictEqual(
			buildStatusBarContent('today', SUMMARY, { currentProjectOnly: false }).text,
			'Today: 00:01:01',
		);
		assert.strictEqual(
			buildStatusBarContent('thisWeek', SUMMARY, { currentProjectOnly: false }).text,
			'This Week: 123:05:07',
		);
		assert.strictEqual(
			buildStatusBarContent('thisMonth', SUMMARY, { currentProjectOnly: false }).text,
			'This Month: 00:00:10',
		);
		assert.strictEqual(
			buildStatusBarContent('thisYear', SUMMARY, { currentProjectOnly: false }).text,
			'This Year: 00:00:20',
		);
		assert.strictEqual(
			buildStatusBarContent('total', SUMMARY, { currentProjectOnly: false }).text,
			'Total: 00:00:30',
		);
	});

	test('should include the sanitized project name and local-source note in the tooltip', () => {
		const all = buildStatusBarContent('today', SUMMARY, { currentProjectOnly: false });
		assert.strictEqual(all.noActiveProject, false);
		assert.ok(all.tooltip.includes('Today · All projects'));
		assert.ok(all.tooltip.includes('Computed locally from the shared database.'));

		const project = buildStatusBarContent('today', SUMMARY, {
			currentProjectOnly: true,
			projectName: '  my\u0000app\r\nnext  project-with-a-very-long-name-that-keeps-going-and-going-beyond-limit ',
		});
		assert.strictEqual(project.text, 'Today: 00:01:01');
		assert.ok(project.tooltip.includes('Project: my app next project\\-with\\-a\\-very\\-long\\-name'));
		// Newlines separate the tooltip lines; other control characters must be gone.
		assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f]/.test(project.tooltip));
		assert.strictEqual(project.noActiveProject, false);
	});

	test('should append a sanitized single-line sync status to the tooltip', () => {
		const plain = buildStatusBarContent('today', SUMMARY, { currentProjectOnly: false });
		const synced = buildStatusBarContent('today', SUMMARY, {
			currentProjectOnly: false,
			syncLine: 'Sync: up to date',
		});
		assert.strictEqual(synced.tooltip, `${plain.tooltip}\nSync: up to date`);

		const hostile = buildStatusBarContent('today', SUMMARY, {
			currentProjectOnly: false,
			syncLine: `  Sync: up\r\n to date\u0000\u0007 ${'x'.repeat(300)}  `,
		});
		const lines = hostile.tooltip.split('\n');
		assert.strictEqual(lines.length, plain.tooltip.split('\n').length + 1);
		const syncLine = lines[lines.length - 1];
		assert.ok(syncLine.startsWith('Sync: up to date'));
		assert.strictEqual(Array.from(syncLine).length, 200);
		assert.ok(!/[\u0000-\u001f\u007f]/.test(syncLine));

		for (const syncLineValue of ['', '   ', '\n\t\r', '\u0000\u0007']) {
			const empty = buildStatusBarContent('today', SUMMARY, {
				currentProjectOnly: false,
				syncLine: syncLineValue,
			});
			assert.strictEqual(empty.tooltip, plain.tooltip);
		}
	});

	test('should show zero without fallback when current-project-only has no project', () => {
		const content = buildStatusBarContent('thisWeek', SUMMARY, { currentProjectOnly: true });
		assert.strictEqual(content.text, 'This Week: 00:00:00');
		assert.strictEqual(content.noActiveProject, true);
		assert.ok(content.tooltip.includes('Current project only — no active file project.'));
		assert.ok(!content.tooltip.includes('All projects'));
	});

	test('should escape markup in tooltip project names while preserving displayed text', () => {
		const hostile = '<img src=x onerror=alert(1)> [link](https://example.test) *bold* _x_ & <b>tag</b>';
		const escaped = escapeMarkdownInline(hostile, 200);
		assert.ok(escaped.includes('\\<img src=x onerror=alert\\(1\\)\\>'));
		assert.ok(escaped.includes('\\[link\\]\\(https://example\\.test\\)'));
		assert.ok(escaped.includes('\\*bold\\*'));
		assert.ok(escaped.includes('\\_x\\_'));
		assert.ok(escaped.includes('\\&'));
		assert.ok(escaped.includes('\\<b\\>tag\\</b\\>'));
		assert.strictEqual(escapeMarkdownInline('my_app'), 'my\\_app');
	});

	test('should use fixed unavailable text and tooltip text', () => {
		const unavailable = buildUnavailableStatus({
			code: 'DATABASE_ERROR',
			message: 'The shared database could not be read.',
		});
		assert.strictEqual(unavailable.text, STATUS_BAR_UNAVAILABLE_TEXT);
		assert.ok(unavailable.tooltip.includes('The shared database could not be read.'));
		assert.strictEqual(STATUS_BAR_LOADING_TEXT, 'Code Time Tracker — loading…');
	});

	test('should compute real local period boundaries for today, week, month and year', () => {
		const wednesday = new Date(2025, 11, 10, 12, 0, 0).getTime();
		assert.strictEqual(
			nextBoundaryEpochMs('today', wednesday),
			new Date(2025, 11, 11, 0, 0, 0).getTime(),
		);
		assert.strictEqual(
			nextBoundaryEpochMs('thisWeek', wednesday),
			new Date(2025, 11, 15, 0, 0, 0).getTime(),
		);
		assert.strictEqual(
			nextBoundaryEpochMs('thisMonth', wednesday),
			new Date(2026, 0, 1, 0, 0, 0).getTime(),
		);
		assert.strictEqual(
			nextBoundaryEpochMs('thisYear', wednesday),
			new Date(2026, 0, 1, 0, 0, 0).getTime(),
		);
		assert.strictEqual(nextBoundaryEpochMs('total', wednesday), undefined);
		assert.strictEqual(nextBoundaryEpochMs('today', Number.NaN), undefined);

		const monday = new Date(2025, 11, 15, 0, 0, 0).getTime();
		assert.strictEqual(
			nextBoundaryEpochMs('thisWeek', monday),
			new Date(2025, 11, 22, 0, 0, 0).getTime(),
		);
	});

	test('should follow DST transitions in America/New_York for day boundaries', () => {
		const modulePath = resolve(__dirname, '..', 'ui', 'status-bar-model.js');
		const script = `
			const model = require(${JSON.stringify(modulePath)});
			const springStart = Date.parse('2026-03-08T00:30:00-05:00');
			const springBoundary = model.nextBoundaryEpochMs('today', springStart);
			const fallStart = Date.parse('2026-11-01T00:30:00-04:00');
			const fallBoundary = model.nextBoundaryEpochMs('today', fallStart);
			console.log(JSON.stringify({ spring: springBoundary - springStart, fall: fallBoundary - fallStart }));
		`;
		const result = spawnSync(process.execPath, ['-e', script], {
			env: { ...process.env, TZ: 'America/New_York' },
			encoding: 'utf8',
		});
		assert.strictEqual(result.status, 0, result.stderr);
		const parsed = JSON.parse(result.stdout) as { spring: number; fall: number };
		// Spring-forward day is 23 h; 00:30 → next midnight is 22.5 h. Fall-back day is 25 h; 24.5 h.
		assert.strictEqual(parsed.spring, 22.5 * 3_600_000);
		assert.strictEqual(parsed.fall, 24.5 * 3_600_000);
	});

	test('should update Global unless a workspace value already overrides the setting', () => {
		assert.strictEqual(settingsUpdateTarget({}), 'global');
		assert.strictEqual(settingsUpdateTarget({ workspaceValue: undefined }), 'global');
		assert.strictEqual(settingsUpdateTarget({ workspaceValue: false }), 'workspace');
		assert.strictEqual(settingsUpdateTarget({ workspaceValue: 'today' }), 'workspace');
	});

	test('should add live session seconds to the displayed value', () => {
		assert.strictEqual(
			buildStatusBarContent('today', SUMMARY, { currentProjectOnly: false, liveSeconds: 30 }).text,
			'Today: 00:01:31',
		);
		assert.strictEqual(
			buildStatusBarContent('today', SUMMARY, {
				currentProjectOnly: true,
				projectName: undefined,
				liveSeconds: 30,
			}).text,
			'Today: 00:00:00',
		);
		assert.strictEqual(
			buildStatusBarContent('today', SUMMARY, { currentProjectOnly: false, liveSeconds: Number.NaN }).text,
			'Today: 00:01:01',
		);
	});

	test('should clip live seconds to the period window and cap them at the idle threshold', () => {
		const now = new Date(2025, 11, 10, 12, 0, 0).getTime();
		const active = { startTimeMs: now - 90_000, lastActivityMs: now - 5_000 };
		assert.strictEqual(liveSeconds('today', now, active, 60_000), 90);
		assert.strictEqual(liveSeconds('total', now, active, 60_000), 90);

		// Idle for five minutes: the end is capped at lastActivity + threshold.
		const idle = { startTimeMs: now - 600_000, lastActivityMs: now - 300_000 };
		assert.strictEqual(liveSeconds('today', now, idle, 60_000), 360);

		// A session opened yesterday 23:55: only the time after midnight counts for today.
		const justAfterMidnight = new Date(2025, 11, 10, 0, 0, 40).getTime();
		const crossing = { startTimeMs: justAfterMidnight - 340_000, lastActivityMs: justAfterMidnight - 5_000 };
		assert.strictEqual(liveSeconds('today', justAfterMidnight, crossing, 60_000), 40);
		assert.strictEqual(liveSeconds('total', justAfterMidnight, crossing, 60_000), 340);

		// Capped end before the current window starts: nothing counts.
		const ended = { startTimeMs: justAfterMidnight - 400_000, lastActivityMs: justAfterMidnight - 380_000 };
		assert.strictEqual(liveSeconds('today', justAfterMidnight, ended, 60_000), 0);

		assert.strictEqual(liveSeconds('today', Number.NaN, active, 60_000), 0);

		// The summary already contains everything up to the last checkpoint; live starts after it.
		const checkpointed = {
			startTimeMs: now - 90_000,
			lastActivityMs: now - 5_000,
			lastPersistedEndMs: now - 60_000,
		};
		assert.strictEqual(liveSeconds('today', now, checkpointed, 60_000), 60);
	});

	test('should measure live seconds on the naive wall-clock timeline on DST days', () => {
		const modulePath = resolve(__dirname, '..', 'ui', 'status-bar-model.js');
		const script = `
			const model = require(${JSON.stringify(modulePath)});
			// 2026-03-08 spring-forward in America/New_York: 01:30 EST to 03:00 EDT is 30 real
			// minutes but 90 naive wall-clock minutes, matching the stored row.
			const start = Date.parse('2026-03-08T01:30:00-05:00');
			const now = Date.parse('2026-03-08T03:00:00-04:00');
			const idleStart = Date.parse('2026-03-08T01:50:00-05:00');
			const idleNow = Date.parse('2026-03-08T03:30:00-04:00');
			console.log(JSON.stringify({
				live: model.liveSeconds('today', now, { startTimeMs: start, lastActivityMs: now }, 600_000),
				idle: model.liveSeconds('today', idleNow, { startTimeMs: idleStart, lastActivityMs: idleStart }, 30 * 60_000),
			}));
		`;
		const result = spawnSync(process.execPath, ['-e', script], {
			env: { ...process.env, TZ: 'America/New_York' },
			encoding: 'utf8',
		});
		assert.strictEqual(result.status, 0, result.stderr);
		const parsed = JSON.parse(result.stdout) as { live: number; idle: number };
		assert.strictEqual(parsed.live, 90 * 60);
		// Idle cap: last activity 01:50 EST + 30 real minutes = 03:20 EDT, so the naive span is 90 minutes.
		assert.strictEqual(parsed.idle, 90 * 60);
	});
});
