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
});
