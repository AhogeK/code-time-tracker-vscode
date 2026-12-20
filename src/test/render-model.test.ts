import * as assert from 'assert';
import type { DailyPoint, DistributionEntry, StatsSnapshot } from '../stats/models';
import {
	buildDistributionBars,
	buildEmptyStateCopy,
	buildProjectFilterState,
	buildTimeOfDayBars,
	buildYearCalendar,
	buildYearlySummaryText,
} from '../webview/render-model';

function snapshotWithProjects(projects: readonly DistributionEntry[]): StatsSnapshot {
	return {
		summary: { today: 0, dailyAverage: 0, thisWeek: 0, thisMonth: 0, thisYear: 0, total: 0 },
		yearlyActivity: { daily: [], activeDays: 0, streaks: { current: 0, max: 0 } },
		recentActivity: { daily: [], totalSeconds: 0 },
		weekHour: { points: [], weekdayCounts: [] },
		hourly: { hours: [], activeDays: 0 },
		languages: [],
		projects,
		timeOfDay: [],
	};
}

suite('Render model', () => {
	test('should zero-fill the four time-of-day bars in fixed order', () => {
		const empty = buildTimeOfDayBars([]);
		assert.deepStrictEqual(
			empty.map((bar) => bar.name),
			['Night', 'Morning', 'Daytime', 'Evening'],
		);
		assert.deepStrictEqual(
			empty.map((bar) => bar.percentLabel),
			['0%', '0%', '0%', '0%'],
		);

		const partial = buildTimeOfDayBars([{ name: 'Daytime', seconds: 3_600 }]);
		assert.strictEqual(partial.length, 4);
		assert.deepStrictEqual(partial[2], {
			name: 'Daytime',
			rangeLabel: '12:00–17:59',
			seconds: 3_600,
			durationLabel: '1h 0m 0s',
			percentLabel: '100%',
			barPercent: 100,
		});
		assert.strictEqual(partial[0].seconds, 0);
		assert.strictEqual(partial[0].rangeLabel, '00:00–05:59');
		assert.strictEqual(partial[0].barPercent, 0);

		const mixed = buildTimeOfDayBars([
			{ name: 'Night', seconds: 1 },
			{ name: 'Morning', seconds: 3 },
		]);
		assert.strictEqual(mixed[0].percentLabel, '25%');
		assert.strictEqual(mixed[1].percentLabel, '75%');
		assert.strictEqual(mixed[0].barPercent, (1 / 3) * 100);
		assert.strictEqual(mixed[1].barPercent, 100);
	});

	test('should scale distribution bars to the longest row against their own total', () => {
		const bars = buildDistributionBars([
			{ name: 'TypeScript', seconds: 3_000 },
			{ name: '<img src=x>', seconds: 1_000 },
		]);
		assert.deepStrictEqual(bars, [
			{
				name: 'TypeScript',
				seconds: 3_000,
				durationLabel: '50m 0s',
				percentLabel: '75%',
				barPercent: 100,
				folded: [],
			},
			{
				name: '<img src=x>',
				seconds: 1_000,
				durationLabel: '16m 40s',
				percentLabel: '25%',
				barPercent: (1 / 3) * 100,
				folded: [],
			},
		]);
		assert.deepStrictEqual(buildDistributionBars([]), []);
	});

	test('should fold shares below 0.1% into an Others row while keeping every folded entry', () => {
		const bars = buildDistributionBars([
			{ name: 'A', seconds: 9_000 },
			{ name: 'B', seconds: 900 },
			{ name: 'C', seconds: 80 },
			{ name: 'D', seconds: 10 },
			{ name: 'E', seconds: 9 },
			{ name: 'F', seconds: 1 },
		]);
		assert.deepStrictEqual(
			bars.map((bar) => ({ name: bar.name, percentLabel: bar.percentLabel })),
			[
				{ name: 'A', percentLabel: '90%' },
				{ name: 'B', percentLabel: '9%' },
				{ name: 'C', percentLabel: '0.8%' },
				{ name: 'D', percentLabel: '0.1%' },
				{ name: 'Others', percentLabel: '0.1%' },
			],
		);
		assert.strictEqual(bars[0].barPercent, 100);
		assert.strictEqual(bars[1].barPercent, 10);
		assert.strictEqual(bars[4].barPercent, (10 / 9_000) * 100);
		assert.deepStrictEqual(bars[4].folded, [
			{ name: 'E', percentLabel: '0.09%' },
			{ name: 'F', percentLabel: '0.01%' },
		]);
	});

	test('should build the yearly summary text with singular and plural day labels', () => {
		assert.strictEqual(
			buildYearlySummaryText(0, { current: 0, max: 0 }),
			'Total Active Days: 0 · Max Streak: 0 days · Current Streak: 0 days',
		);
		assert.strictEqual(
			buildYearlySummaryText(5, { current: 1, max: 2 }),
			'Total Active Days: 5 · Max Streak: 2 days · Current Streak: 1 day',
		);
	});

	test('should align yearly points to a Monday-first calendar offset', () => {
		const points: DailyPoint[] = [
			{ date: '2025-12-08', seconds: 60 },
			{ date: '2025-12-09', seconds: 0 },
		];
		const monday = buildYearCalendar(points);
		assert.strictEqual(monday.leadingBlanks, 0);
		assert.strictEqual(monday.columns, 1);
		assert.deepStrictEqual(monday.cells, points);

		assert.strictEqual(buildYearCalendar([{ date: '2025-12-10', seconds: 1 }]).leadingBlanks, 2);
		assert.strictEqual(buildYearCalendar([{ date: '2025-12-14', seconds: 1 }]).leadingBlanks, 6);
		assert.strictEqual(buildYearCalendar([{ date: 'not-a-date', seconds: 1 }]).leadingBlanks, 0);
		assert.deepStrictEqual(buildYearCalendar([]), {
			leadingBlanks: 0,
			cells: [],
			columns: 0,
			monthTicks: [],
		});
	});

	test('should place month labels at the column where each month begins', () => {
		const points: DailyPoint[] = [];
		for (let day = 0; day < 39; day += 1) {
			const stamp = new Date(Date.UTC(2025, 11, 8 + day)).toISOString().slice(0, 10);
			points.push({ date: stamp, seconds: 60 });
		}
		const calendar = buildYearCalendar(points);
		assert.strictEqual(calendar.columns, 6);
		assert.deepStrictEqual(calendar.monthTicks, [
			{ column: 0, label: 'Dec' },
			{ column: 3, label: 'Jan' },
		]);
	});

	test('should show the filter chip only while a project filter is active', () => {
		const snapshot = snapshotWithProjects([{ name: 'alpha', seconds: 30 }]);
		assert.strictEqual(buildProjectFilterState('alpha', snapshot, []).chipText, 'Project: alpha');
		assert.strictEqual(buildProjectFilterState(null, snapshot, []).chipText, null);
	});

	test('should offer every project name as a suggestion including one named Other', () => {
		const snapshot = snapshotWithProjects([
			{ name: 'Other', seconds: 30 },
			{ name: 'alpha', seconds: 20 },
			{ name: 'alpha', seconds: 10 },
		]);
		const state = buildProjectFilterState(null, snapshot, []);
		assert.deepStrictEqual(state.options, ['Other', 'alpha']);
	});

	test('should keep the known projects from unfiltered snapshots while a filter is active', () => {
		const unfiltered = buildProjectFilterState(
			null,
			snapshotWithProjects([
				{ name: 'alpha', seconds: 30 },
				{ name: 'beta', seconds: 20 },
			]),
			[],
		);
		assert.deepStrictEqual(unfiltered.options, ['alpha', 'beta']);
		const filtered = buildProjectFilterState(
			'gamma',
			snapshotWithProjects([{ name: 'gamma', seconds: 30 }]),
			unfiltered.options,
		);
		assert.deepStrictEqual(filtered.options, ['alpha', 'beta']);
		assert.strictEqual(filtered.chipText, 'Project: gamma');
	});

	test('should replace the filter suggestions with the current unfiltered distribution', () => {
		const first = buildProjectFilterState(
			null,
			snapshotWithProjects([
				{ name: 'alpha', seconds: 30 },
				{ name: 'beta', seconds: 20 },
			]),
			[],
		);
		assert.deepStrictEqual(first.options, ['alpha', 'beta']);
		const second = buildProjectFilterState(
			null,
			snapshotWithProjects([{ name: 'gamma', seconds: 10 }]),
			first.options,
		);
		assert.deepStrictEqual(second.options, ['gamma']);
	});

	test('should offer every project as a suggestion without a fixed cap', () => {
		const projects = [
			{ name: 'Other', seconds: 100 },
			...Array.from({ length: 150 }, (_, index) => ({
				name: `project-${index}`,
				seconds: index,
			})),
		];
		const state = buildProjectFilterState(null, snapshotWithProjects(projects), []);
		assert.strictEqual(state.options.length, 151);
		assert.ok(state.options.includes('Other'));
		assert.ok(state.options.includes('project-149'));
	});

	test('should use a filter aware empty state copy', () => {
		const unfiltered = buildEmptyStateCopy(null);
		const filtered = buildEmptyStateCopy('alpha');
		assert.strictEqual(unfiltered.heading, 'No coding activity recorded yet');
		assert.notStrictEqual(filtered.heading, unfiltered.heading);
		assert.ok(!filtered.heading.includes('No coding activity recorded yet'));
		assert.ok(filtered.heading.includes('alpha'));
	});
});
