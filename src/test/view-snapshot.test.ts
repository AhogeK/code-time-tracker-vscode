import * as assert from 'assert';
import type { DailyPoint, StatsSnapshot } from '../stats/models';
import { computeStatsSnapshot } from '../stats/statistics';
import { MIN_WALL_CLOCK_MS } from '../stats/time-range';
import {
	MAX_DISTRIBUTION_ENTRIES,
	MAX_STREAK_DAYS,
	parseStatsSnapshot,
	parseSummaryStats,
	toViewSnapshot,
} from '../stats/view-snapshot';

function dateKey(dayOffsetFromStart: number): string {
	const date = new Date(Date.UTC(2024, 11, 10 + dayOffsetFromStart));
	const pad = (value: number): string => String(value).padStart(2, '0');
	return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function daily(count: number): DailyPoint[] {
	return Array.from({ length: count }, (_, index) => ({ date: dateKey(index), seconds: 0 }));
}

function emptySnapshot(): StatsSnapshot {
	return {
		summary: { today: 0, dailyAverage: 0, thisWeek: 0, thisMonth: 0, thisYear: 0, total: 0 },
		yearlyActivity: { daily: daily(366), activeDays: 0, streaks: { current: 0, max: 0 } },
		recentActivity: { daily: daily(30), totalSeconds: 0 },
		weekHour: { points: [], weekdayCounts: [] },
		hourly: {
			hours: Array.from({ length: 24 }, (_, hour) => ({ hour, averageSeconds: 0 })),
			activeDays: 0,
		},
		languages: [],
		projects: [],
		timeOfDay: [],
	};
}

function withOwnKey(value: object, key: string, nested: unknown): object {
	const clone = structuredClone(value) as Record<string, unknown>;
	Object.defineProperty(clone, key, { value: nested, enumerable: true, configurable: true });
	return clone;
}

suite('View snapshot cap and parsers', () => {
	test('should cap projects to the top entries plus Other while preserving the sum', () => {
		const snapshot = emptySnapshot();
		const projects = Array.from({ length: 30 }, (_, index) => ({
			name: `project-${index}`,
			seconds: (30 - index) * 100,
		}));
		const capped = toViewSnapshot({ ...snapshot, projects });
		assert.strictEqual(capped.projects.length, MAX_DISTRIBUTION_ENTRIES);
		assert.strictEqual(capped.projects[0].name, 'Other');
		assert.strictEqual(capped.projects[0].seconds, 19_000);
		assert.strictEqual(capped.projects[1].seconds, 3_000);
		assert.strictEqual(capped.projects[11].seconds, 2_000);
		assert.strictEqual(
			capped.projects.reduce((sum, entry) => sum + entry.seconds, 0),
			projects.reduce((sum, entry) => sum + entry.seconds, 0),
		);
	});

	test('should merge the remainder into an existing Other bucket', () => {
		const snapshot = emptySnapshot();
		const languages = [
			{ name: 'TypeScript', seconds: 5_000 },
			{ name: 'Other', seconds: 100 },
			...Array.from({ length: 11 }, (_, index) => ({ name: `lang-${index}`, seconds: 10 })),
		];
		const capped = toViewSnapshot({ ...snapshot, languages });
		// Keeping 11 entries includes the existing Other (index 1), so the remainder merges into it
		// and the capped list has 11 entries rather than 12.
		assert.strictEqual(capped.languages.length, MAX_DISTRIBUTION_ENTRIES - 1);
		assert.deepStrictEqual(capped.languages.find((entry) => entry.name === 'Other'), {
			name: 'Other',
			seconds: 120,
		});
		assert.strictEqual(
			capped.languages.reduce((sum, entry) => sum + entry.seconds, 0),
			5_000 + 100 + 110,
		);
	});

	test('should leave small distributions untouched and not share arrays', () => {
		const snapshot = emptySnapshot();
		const languages = [{ name: 'Kotlin', seconds: 10 }];
		const view = toViewSnapshot({ ...snapshot, languages });
		assert.deepStrictEqual(view.languages, languages);
		assert.notStrictEqual(view.languages, languages);
		assert.notStrictEqual(view.yearlyActivity.daily, snapshot.yearlyActivity.daily);
	});

	test('should round-trip a valid view snapshot into fresh objects', () => {
		const snapshot = emptySnapshot();
		const view = toViewSnapshot({
			...snapshot,
			summary: { today: 1, dailyAverage: 2, thisWeek: 3, thisMonth: 4, thisYear: 5, total: 6 },
			timeOfDay: [{ name: 'Daytime', seconds: 30 }],
		});
		const parsed = parseStatsSnapshot(view);
		assert.deepStrictEqual(parsed, view);
		assert.notStrictEqual(parsed, view);
		assert.notStrictEqual(parsed?.summary, view.summary);
		assert.notStrictEqual(parsed?.languages, view.languages);
	});

	test('should accept the pre-1970 yearly dates produced at the minimum wall-clock boundary', () => {
		const snapshot = computeStatsSnapshot([], MIN_WALL_CLOCK_MS);
		assert.ok(snapshot.yearlyActivity.daily[0].date < '1970-01-01');
		const parsed = parseStatsSnapshot(toViewSnapshot(snapshot));
		assert.notStrictEqual(parsed, null);
		assert.deepStrictEqual(parsed?.yearlyActivity.daily, snapshot.yearlyActivity.daily);
	});

	test('should reject malformed or non-plain snapshots fail-closed', () => {
		const valid = emptySnapshot();
		assert.strictEqual(parseStatsSnapshot(null), null);
		assert.strictEqual(parseStatsSnapshot([]), null);
		assert.strictEqual(parseStatsSnapshot({ ...valid, extra: true }), null);
		const missingProject = { ...valid } as Record<string, unknown>;
		delete missingProject.projects;
		assert.strictEqual(parseStatsSnapshot(missingProject), null);
		assert.strictEqual(parseStatsSnapshot(withOwnKey(valid, '__proto__', {})), null);
		assert.strictEqual(
			parseStatsSnapshot(Object.assign(Object.create({ inherited: true }), valid)),
			null,
		);

		const badSummary = { ...valid, summary: { ...valid.summary, today: -1 } };
		assert.strictEqual(parseStatsSnapshot(badSummary), null);
		const floatSummary = { ...valid, summary: { ...valid.summary, total: 1.5 } };
		assert.strictEqual(parseStatsSnapshot(floatSummary), null);
		const nanSummary = { ...valid, summary: { ...valid.summary, total: Number.NaN } };
		assert.strictEqual(parseStatsSnapshot(nanSummary), null);
		const extraSummary = { ...valid, summary: { ...valid.summary, extra: 0 } };
		assert.strictEqual(parseStatsSnapshot(extraSummary), null);
	});

	test('should enforce fixed array shapes and value ranges', () => {
		const valid = emptySnapshot();
		assert.strictEqual(
			parseStatsSnapshot({
				...valid,
				yearlyActivity: { ...valid.yearlyActivity, daily: daily(365) },
			}),
			null,
		);
		const decreasing = [...valid.yearlyActivity.daily];
		decreasing[1] = { ...decreasing[1], date: decreasing[0].date };
		assert.strictEqual(
			parseStatsSnapshot({
				...valid,
				yearlyActivity: { ...valid.yearlyActivity, daily: decreasing },
			}),
			null,
		);
		const badDate = [...valid.yearlyActivity.daily];
		badDate[0] = { date: '2025-02-30', seconds: 0 };
		assert.strictEqual(
			parseStatsSnapshot({ ...valid, yearlyActivity: { ...valid.yearlyActivity, daily: badDate } }),
			null,
		);
		assert.strictEqual(
			parseStatsSnapshot({
				...valid,
				yearlyActivity: {
					...valid.yearlyActivity,
					streaks: { current: MAX_STREAK_DAYS + 1, max: 0 },
				},
			}),
			null,
		);
		assert.notStrictEqual(
			parseStatsSnapshot({
				...valid,
				yearlyActivity: {
					...valid.yearlyActivity,
					streaks: { current: MAX_STREAK_DAYS, max: 0 },
				},
			}),
			null,
		);
		assert.strictEqual(
			parseStatsSnapshot({
				...valid,
				weekHour: { points: [{ dayOfWeek: 8, hour: 0, averageSeconds: 1 }], weekdayCounts: [] },
			}),
			null,
		);
		assert.strictEqual(
			parseStatsSnapshot({
				...valid,
				weekHour: { points: [{ dayOfWeek: 1, hour: 24, averageSeconds: 1 }], weekdayCounts: [] },
			}),
			null,
		);
		assert.strictEqual(
			parseStatsSnapshot({
				...valid,
				weekHour: {
					points: Array.from({ length: 169 }, () => ({ dayOfWeek: 1, hour: 0, averageSeconds: 0 })),
					weekdayCounts: [],
				},
			}),
			null,
		);
		assert.strictEqual(
			parseStatsSnapshot({
				...valid,
				hourly: { hours: valid.hourly.hours.slice(0, 23), activeDays: 0 },
			}),
			null,
		);
		const swappedHours = [...valid.hourly.hours];
		swappedHours[0] = { hour: 1, averageSeconds: 0 };
		assert.strictEqual(
			parseStatsSnapshot({ ...valid, hourly: { hours: swappedHours, activeDays: 0 } }),
			null,
		);
		assert.strictEqual(
			parseStatsSnapshot({
				...valid,
				languages: Array.from({ length: 13 }, (_, index) => ({ name: `l${index}`, seconds: 1 })),
			}),
			null,
		);
		assert.strictEqual(
			parseStatsSnapshot({ ...valid, timeOfDay: [{ name: 'Midnight', seconds: 1 }] }),
			null,
		);
		assert.strictEqual(
			parseStatsSnapshot({ ...valid, projects: [{ name: 'x'.repeat(256), seconds: 1 }] }),
			null,
		);
		assert.notStrictEqual(
			parseStatsSnapshot({ ...valid, projects: [{ name: '', seconds: 1 }] }),
			null,
		);
	});

	test('should validate summary values with a strict fresh parser', () => {
		const summary = { today: 1, dailyAverage: 2, thisWeek: 3, thisMonth: 4, thisYear: 5, total: 6 };
		const parsed = parseSummaryStats(summary);
		assert.deepStrictEqual(parsed, summary);
		assert.notStrictEqual(parsed, summary);
		assert.strictEqual(parseSummaryStats({ ...summary, extra: 1 }), null);
		assert.strictEqual(parseSummaryStats({ ...summary, today: '1' }), null);
		assert.strictEqual(parseSummaryStats(null), null);
	});

	test('should keep the maximum-cardinality view snapshot serialized under 48 KiB', () => {
		const snapshot = emptySnapshot();
		const full: StatsSnapshot = {
			...snapshot,
			weekHour: {
				points: Array.from({ length: 168 }, (_, index) => ({
					dayOfWeek: Math.floor(index / 24) + 1,
					hour: index % 24,
					averageSeconds: 99_999,
				})),
				weekdayCounts: Array.from({ length: 7 }, (_, index) => ({ dayOfWeek: index + 1, days: 99 })),
			},
			languages: Array.from({ length: 12 }, (_, index) => ({
				name: `${index}-${'x'.repeat(250)}`,
				seconds: 1_000_000 - index,
			})),
			projects: Array.from({ length: 12 }, (_, index) => ({
				name: `${index}-${'p'.repeat(250)}`,
				seconds: 1_000_000 - index,
			})),
			timeOfDay: [
				{ name: 'Night', seconds: 1 },
				{ name: 'Morning', seconds: 2 },
				{ name: 'Daytime', seconds: 3 },
				{ name: 'Evening', seconds: 4 },
			],
		};
		const view = toViewSnapshot(full);
		const serialized = JSON.stringify(view);
		assert.ok(serialized.length < 48 * 1024, `serialized ${serialized.length} bytes`);
		assert.notStrictEqual(parseStatsSnapshot(JSON.parse(serialized)), null);
	});
});
