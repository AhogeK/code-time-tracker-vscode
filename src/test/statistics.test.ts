import * as assert from 'assert';
import {
	computeDailyActivity,
	computeHourlyDistribution,
	computeLanguageDistribution,
	computeProjectDistribution,
	computeRecentActivity,
	computeStatsSnapshot,
	computeStreaks,
	computeSummary,
	computeTimeOfDayDistribution,
	computeWeekHourDistribution,
	computeYearlyActivity,
	parseSessionFacts,
} from '../stats/statistics';
import type { StatsRow } from '../stats/models';
import { parseLocalDateTime } from '../stats/time-range';

function at(text: string): number {
	const value = parseLocalDateTime(text);
	if (value === null) {
		throw new Error(`invalid fixture timestamp: ${text}`);
	}
	return value;
}

function row(startTime: string, endTime: string, projectName = 'demo', language = 'TypeScript'): StatsRow {
	return { startTime, endTime, projectName, language };
}

const NOW = '2025-12-10T12:00:00';

suite('Local statistics', () => {
	test('should compute the summary periods from merged overlaps and the daily average from the first session day', () => {
		const rows: StatsRow[] = [
			row('2025-12-10T10:00:00', '2025-12-10T10:30:00'),
			row('2025-12-10T10:15:00', '2025-12-10T10:45:00'),
			row('2025-12-09T23:50:00', '2025-12-10T00:10:00'),
			row('2025-12-09T09:00:00', '2025-12-09T09:10:00'),
			row('2025-12-02T08:00:00', '2025-12-02T08:05:00'),
			row('2025-01-05T07:00:00', '2025-01-05T07:01:30'),
			row('2024-06-01T10:00:00', '2024-06-01T10:02:00'),
		];
		const now = at(NOW);
		const summary = computeSummary(parseSessionFacts(rows, now), now);
		assert.deepStrictEqual(summary, {
			today: 3300,
			dailyAverage: 8,
			thisWeek: 4500,
			thisMonth: 4800,
			thisYear: 4890,
			total: 5010,
		});
	});

	test('should zero-fill daily activity only inside the requested range and split at midnight', () => {
		const rows: StatsRow[] = [
			row('2025-12-09T23:50:00', '2025-12-10T00:10:00'),
			row('2025-12-10T10:00:00', '2025-12-10T10:30:00'),
			row('2025-12-10T10:15:00', '2025-12-10T10:45:00'),
		];
		const facts = parseSessionFacts(rows, at(NOW));
		const daily = computeDailyActivity(facts, {
			startMs: at('2025-12-08T00:00:00'),
			endMs: at('2025-12-11T00:00:00'),
		});
		assert.deepStrictEqual(daily, [
			{ date: '2025-12-08', seconds: 0 },
			{ date: '2025-12-09', seconds: 600 },
			{ date: '2025-12-10', seconds: 3300 },
		]);
	});

	test('should compute current and maximum coding streaks', () => {
		const rows: StatsRow[] = ['2025-12-01', '2025-12-02', '2025-12-03', '2025-12-07', '2025-12-08', '2025-12-09', '2025-12-10'].map(
			(day) => row(`${day}T10:00:00`, `${day}T10:10:00`),
		);
		const now = at(NOW);
		assert.deepStrictEqual(computeStreaks(parseSessionFacts(rows, now), now), { current: 4, max: 4 });

		const yesterdayOnly: StatsRow[] = ['2025-12-07', '2025-12-08', '2025-12-09'].map((day) =>
			row(`${day}T10:00:00`, `${day}T10:10:00`),
		);
		assert.deepStrictEqual(computeStreaks(parseSessionFacts(yesterdayOnly, now), now), {
			current: 3,
			max: 3,
		});

		const stale: StatsRow[] = ['2025-12-01', '2025-12-02', '2025-12-03', '2025-12-06', '2025-12-07', '2025-12-08'].map(
			(day) => row(`${day}T10:00:00`, `${day}T10:10:00`),
		);
		assert.deepStrictEqual(computeStreaks(parseSessionFacts(stale, now), now), { current: 0, max: 3 });
	});

	test('should return a 30-day recent activity window ending today', () => {
		const rows: StatsRow[] = [
			row('2025-12-09T23:30:00', '2025-12-10T00:30:00'),
			row('2025-12-10T00:10:00', '2025-12-10T00:40:00'),
			row('2025-11-01T10:00:00', '2025-11-01T11:00:00'),
		];
		const now = at(NOW);
		const recent = computeRecentActivity(parseSessionFacts(rows, now), now);
		assert.strictEqual(recent.daily.length, 30);
		assert.strictEqual(recent.daily[0].date, '2025-11-11');
		assert.strictEqual(recent.daily[29].date, '2025-12-10');
		assert.strictEqual(recent.daily[28].seconds, 1800);
		assert.strictEqual(recent.daily[29].seconds, 2400);
		assert.strictEqual(recent.totalSeconds, 4200);
	});

	test('should average the week-hour heatmap over weekday occurrences in the window', () => {
		const rows: StatsRow[] = [
			row('2025-12-08T10:00:00', '2025-12-08T10:30:00'),
			row('2025-12-08T10:15:00', '2025-12-08T11:00:00'),
			row('2025-12-08T11:30:00', '2025-12-08T12:15:00'),
			row('2025-12-09T23:30:00', '2025-12-09T23:45:00'),
		];
		const facts = parseSessionFacts(rows, at(NOW));
		const oneWeek = computeWeekHourDistribution(facts, {
			startMs: at('2025-12-08T00:00:00'),
			endMs: at('2025-12-15T00:00:00'),
		});
		assert.deepStrictEqual(oneWeek.weekdayCounts, [
			{ dayOfWeek: 1, days: 1 },
			{ dayOfWeek: 2, days: 1 },
			{ dayOfWeek: 3, days: 1 },
			{ dayOfWeek: 4, days: 1 },
			{ dayOfWeek: 5, days: 1 },
			{ dayOfWeek: 6, days: 1 },
			{ dayOfWeek: 7, days: 1 },
		]);
		assert.deepStrictEqual(oneWeek.points, [
			{ dayOfWeek: 1, hour: 10, averageSeconds: 3600 },
			{ dayOfWeek: 1, hour: 11, averageSeconds: 1800 },
			{ dayOfWeek: 1, hour: 12, averageSeconds: 900 },
			{ dayOfWeek: 2, hour: 23, averageSeconds: 900 },
		]);

		const twoWeeks = computeWeekHourDistribution(facts, {
			startMs: at('2025-12-08T00:00:00'),
			endMs: at('2025-12-22T00:00:00'),
		});
		assert.strictEqual(twoWeeks.weekdayCounts[0].days, 2);
		assert.deepStrictEqual(twoWeeks.points[0], { dayOfWeek: 1, hour: 10, averageSeconds: 1800 });
		assert.deepStrictEqual(twoWeeks.points[3], { dayOfWeek: 2, hour: 23, averageSeconds: 450 });
	});

	test('should default the week-hour window to the sessions own date span', () => {
		const rows: StatsRow[] = [
			row('2025-12-08T10:00:00', '2025-12-08T11:00:00'),
			row('2025-12-09T23:30:00', '2025-12-09T23:45:00'),
		];
		const facts = parseSessionFacts(rows, at(NOW));
		const stats = computeWeekHourDistribution(facts);
		assert.deepStrictEqual(stats.weekdayCounts, [
			{ dayOfWeek: 1, days: 1 },
			{ dayOfWeek: 2, days: 1 },
		]);
		assert.deepStrictEqual(stats.points, [
			{ dayOfWeek: 1, hour: 10, averageSeconds: 3600 },
			{ dayOfWeek: 2, hour: 23, averageSeconds: 900 },
		]);
	});

	test('should compute overall hourly averages from raw accumulation over active days', () => {
		const rows: StatsRow[] = [
			row('2025-12-09T10:00:00', '2025-12-09T11:30:00'),
			row('2025-12-09T10:00:00', '2025-12-09T11:00:00'),
			row('2025-12-10T10:00:00', '2025-12-10T10:30:00'),
		];
		const facts = parseSessionFacts(rows, at(NOW));
		const hourly = computeHourlyDistribution(facts);
		assert.strictEqual(hourly.hours.length, 24);
		assert.strictEqual(hourly.activeDays, 2);
		assert.strictEqual(hourly.hours[10].averageSeconds, 4500);
		assert.strictEqual(hourly.hours[11].averageSeconds, 900);
		assert.strictEqual(hourly.hours[0].averageSeconds, 0);

		const windowed = computeHourlyDistribution(facts, {
			startMs: at('2025-12-10T00:00:00'),
			endMs: at('2025-12-11T00:00:00'),
		});
		assert.strictEqual(windowed.activeDays, 1);
		assert.strictEqual(windowed.hours[10].averageSeconds, 1800);
	});

	test('should accumulate language durations by canonical display bucket', () => {
		const rows: StatsRow[] = [
			row('2025-12-10T10:00:00', '2025-12-10T10:10:00', 'demo', 'typescript'),
			row('2025-12-10T10:10:00', '2025-12-10T10:20:00', 'demo', 'TypeScript'),
			row('2025-12-10T10:00:00', '2025-12-10T10:10:00', 'demo', 'kotlin'),
			row('2025-12-10T10:05:00', '2025-12-10T10:15:00', 'demo', 'kotlin'),
			row('2025-12-10T10:00:00', '2025-12-10T10:01:00', 'demo', 'plaintext'),
			row('2025-12-10T10:00:00', '2025-12-10T10:00:30', 'demo', 'Text'),
			row('2025-12-10T10:00:00', '2025-12-10T10:00:40', 'demo', 'notebook'),
			row('2025-12-10T10:00:00', '2025-12-10T10:00:10', 'demo', 'textmate'),
			row('2025-12-10T10:00:00', '2025-12-10T10:00:05', 'demo', 'scminput'),
			row('2025-12-10T10:00:00', '2025-12-10T10:00:30', 'demo', 'MyCustomLang'),
		];
		const languages = computeLanguageDistribution(parseSessionFacts(rows, at(NOW)));
		assert.deepStrictEqual(languages, [
			{ name: 'Kotlin', seconds: 1200 },
			{ name: 'TypeScript', seconds: 1200 },
			{ name: 'Text', seconds: 90 },
			{ name: 'Other', seconds: 55 },
			{ name: 'MyCustomLang', seconds: 30 },
		]);
	});

	test('should accumulate project durations by raw project name', () => {
		const rows: StatsRow[] = [
			row('2025-12-10T10:00:00', '2025-12-10T10:20:00', 'beta'),
			row('2025-12-10T11:00:00', '2025-12-10T11:10:00', 'alpha'),
			row('2025-12-10T11:05:00', '2025-12-10T11:15:00', 'alpha'),
		];
		const projects = computeProjectDistribution(parseSessionFacts(rows, at(NOW)));
		assert.deepStrictEqual(projects, [
			{ name: 'beta', seconds: 1200 },
			{ name: 'alpha', seconds: 1200 },
		]);
	});

	test('should merge overlapping intervals before slicing time-of-day buckets', () => {
		const rows: StatsRow[] = [
			row('2025-12-10T05:30:00', '2025-12-10T06:30:00'),
			row('2025-12-10T11:30:00', '2025-12-10T12:30:00'),
			row('2025-12-10T17:30:00', '2025-12-10T18:30:00'),
			row('2025-12-10T23:30:00', '2025-12-10T23:45:00'),
			row('2025-12-10T22:00:00', '2025-12-10T23:00:00'),
			row('2025-12-10T22:30:00', '2025-12-10T23:30:00'),
		];
		const timeOfDay = computeTimeOfDayDistribution(parseSessionFacts(rows, at(NOW)));
		assert.deepStrictEqual(timeOfDay, [
			{ name: 'Evening', seconds: 8100 },
			{ name: 'Morning', seconds: 3600 },
			{ name: 'Daytime', seconds: 3600 },
			{ name: 'Night', seconds: 1800 },
		]);
	});

	test('should apportion fractional buckets so their sum equals the truncated total', () => {
		const rows: StatsRow[] = [
			row('2025-12-10T10:00:00.000', '2025-12-10T10:00:01.500', 'demo', 'AlphaLang'),
			row('2025-12-10T10:01:00.000', '2025-12-10T10:01:01.500', 'demo', 'BetaLang'),
		];
		const facts = parseSessionFacts(rows, at(NOW));
		const languages = computeLanguageDistribution(facts);
		assert.deepStrictEqual(languages, [
			{ name: 'AlphaLang', seconds: 2 },
			{ name: 'BetaLang', seconds: 1 },
		]);
		assert.strictEqual(
			languages.reduce((sum, entry) => sum + entry.seconds, 0),
			computeSummary(facts, at(NOW)).total,
		);
	});

	test('should exclude a midnight end date from the week-hour weekday count', () => {
		const rows: StatsRow[] = [row('2025-12-08T23:00:00', '2025-12-09T00:00:00')];
		const facts = parseSessionFacts(rows, at(NOW));
		const stats = computeWeekHourDistribution(facts);
		assert.deepStrictEqual(stats.weekdayCounts, [{ dayOfWeek: 1, days: 1 }]);
		assert.deepStrictEqual(stats.points, [{ dayOfWeek: 1, hour: 23, averageSeconds: 3600 }]);
	});

	test('should report weekday counts for an explicit window even when no session overlaps', () => {
		const rows: StatsRow[] = [row('2025-12-08T23:00:00', '2025-12-08T23:10:00')];
		const facts = parseSessionFacts(rows, at(NOW));
		const stats = computeWeekHourDistribution(facts, {
			startMs: at('2025-12-10T00:00:00'),
			endMs: at('2025-12-12T00:00:00'),
		});
		assert.deepStrictEqual(stats.points, []);
		assert.deepStrictEqual(stats.weekdayCounts, [
			{ dayOfWeek: 3, days: 1 },
			{ dayOfWeek: 4, days: 1 },
		]);
	});

	test('should include a week-hour cell whose average floors to zero', () => {
		const rows: StatsRow[] = [row('2025-12-08T10:00:00', '2025-12-08T10:00:01')];
		const facts = parseSessionFacts(rows, at(NOW));
		const stats = computeWeekHourDistribution(facts, {
			startMs: at('2025-12-08T00:00:00'),
			endMs: at('2025-12-22T00:00:00'),
		});
		assert.deepStrictEqual(stats.points, [{ dayOfWeek: 1, hour: 10, averageSeconds: 0 }]);
	});

	test('should keep the default week-hour window over the sessions own uncapped date span', () => {
		const rows: StatsRow[] = [
			row('2024-12-08T10:00:00', '2024-12-08T10:30:00'),
			row('2025-12-20T10:00:00', '2025-12-20T10:30:00'),
		];
		const facts = parseSessionFacts(rows, at(NOW));
		const stats = computeWeekHourDistribution(facts);
		assert.strictEqual(
			stats.weekdayCounts.reduce((sum, entry) => sum + entry.days, 0),
			378,
		);
		assert.deepStrictEqual(stats.points, [
			{ dayOfWeek: 6, hour: 10, averageSeconds: 33 },
			{ dayOfWeek: 7, hour: 10, averageSeconds: 33 },
		]);
	});

	test('should leave an explicit week-hour range uncapped and return counts without facts', () => {
		const rows: StatsRow[] = [
			row('2025-12-08T10:00:00', '2025-12-08T10:30:00'),
		];
		const facts = parseSessionFacts(rows, at(NOW));
		const longRange = computeWeekHourDistribution(facts, {
			startMs: at('2024-12-01T00:00:00'),
			endMs: at('2025-12-15T00:00:00'),
		});
		assert.strictEqual(
			longRange.weekdayCounts.reduce((sum, entry) => sum + entry.days, 0),
			379,
		);
		assert.deepStrictEqual(longRange.points, [
			{ dayOfWeek: 1, hour: 10, averageSeconds: 33 },
		]);

		const empty = computeWeekHourDistribution([], {
			startMs: at('2025-12-10T00:00:00'),
			endMs: at('2025-12-12T00:00:00'),
		});
		assert.deepStrictEqual(empty.points, []);
		assert.deepStrictEqual(empty.weekdayCounts, [
			{ dayOfWeek: 3, days: 1 },
			{ dayOfWeek: 4, days: 1 },
		]);
	});

	test('should accumulate full weeks and join adjacent sub-second sessions in week-hour cells', () => {
		const overlapRows: StatsRow[] = [
			row('2025-01-01T00:00:00', '2025-01-08T00:00:00'),
			row('2025-01-07T00:00:00', '2025-01-14T00:00:00'),
		];
		const overlap = computeWeekHourDistribution(parseSessionFacts(overlapRows, at(NOW)));
		assert.deepStrictEqual(
			overlap.weekdayCounts,
			[1, 2, 3, 4, 5, 6, 7].map((dayOfWeek) => ({
				dayOfWeek,
				days: dayOfWeek === 2 ? 1 : 2,
			})),
		);
		assert.strictEqual(overlap.points.length, 168);
		for (const point of overlap.points) {
			assert.strictEqual(point.averageSeconds, 3600);
		}

		const adjacentRows: StatsRow[] = [
			row('2025-12-08T10:00:00.000', '2025-12-08T10:00:00.600'),
			row('2025-12-08T10:00:00.600', '2025-12-08T10:00:01.200'),
		];
		const adjacent = computeWeekHourDistribution(parseSessionFacts(adjacentRows, at(NOW)));
		assert.deepStrictEqual(adjacent.points, [{ dayOfWeek: 1, hour: 10, averageSeconds: 1 }]);
	});

	test('should add whole local days to time-of-day buckets in one step', () => {
		const rows: StatsRow[] = [row('2025-12-01T00:00:00', '2025-12-04T00:00:00')];
		const facts = parseSessionFacts(rows, at(NOW));
		const timeOfDay = computeTimeOfDayDistribution(facts);
		const perBucket = 3 * 6 * 3600;
		assert.deepStrictEqual(timeOfDay, [
			{ name: 'Night', seconds: perBucket },
			{ name: 'Morning', seconds: perBucket },
			{ name: 'Daytime', seconds: perBucket },
			{ name: 'Evening', seconds: perBucket },
		]);
		assert.strictEqual(
			timeOfDay.reduce((sum, entry) => sum + entry.seconds, 0),
			3 * 24 * 3600,
		);
	});

	test('should reject a nowMs outside the supported wall-clock range', () => {
		const rows: StatsRow[] = [row('2025-12-10T10:00:00', '2025-12-10T10:05:00')];
		assert.throws(() => computeStatsSnapshot(rows, Number.NaN), RangeError);
		assert.throws(() => computeStatsSnapshot(rows, 9_000_000_000_000_000), RangeError);
		assert.throws(() => computeStatsSnapshot(rows, at('1970-01-01T00:00:00') - 1), RangeError);
	});

	test('should not count a day as active when its hourly slices are all sub-second', () => {
		const rows: StatsRow[] = [row('2025-12-10T10:00:00.200', '2025-12-10T10:00:00.800')];
		const facts = parseSessionFacts(rows, at(NOW));
		const hourly = computeHourlyDistribution(facts);
		assert.strictEqual(hourly.activeDays, 0);
		assert.strictEqual(hourly.hours[10].averageSeconds, 0);
	});

	test('should accept 9-digit fractional timestamps and still produce 366 yearly points', () => {
		const rows: StatsRow[] = [
			row('2025-12-10T10:00:00.123456789', '2025-12-10T10:00:01.987654321'),
		];
		const now = at('2025-12-10T12:00:00');
		const snapshot = computeStatsSnapshot(rows, now);
		assert.strictEqual(snapshot.yearlyActivity.daily.length, 366);
		assert.strictEqual(snapshot.yearlyActivity.daily[365].date, '2025-12-10');
		assert.strictEqual(snapshot.yearlyActivity.daily[365].seconds, 1);
		assert.strictEqual(snapshot.yearlyActivity.activeDays, 1);
		assert.deepStrictEqual(snapshot.yearlyActivity.streaks, { current: 1, max: 1 });
	});

	test('should clip daily activity to the exact half-open range bounds', () => {
		const rows: StatsRow[] = [
			row('2025-12-10T09:00:00', '2025-12-10T10:30:00'),
			row('2025-12-10T11:00:00', '2025-12-10T11:30:00'),
			row('2025-12-10T11:45:00', '2025-12-10T13:00:00'),
		];
		const daily = computeDailyActivity(parseSessionFacts(rows, at(NOW)), {
			startMs: at('2025-12-10T10:00:00'),
			endMs: at('2025-12-10T12:00:00'),
		});
		assert.deepStrictEqual(daily, [{ date: '2025-12-10', seconds: 4500 }]);
	});

	test('should exclude sessions later today from yearly and recent daily points', () => {
		const rows: StatsRow[] = [row('2025-12-10T14:00:00', '2025-12-10T14:30:00')];
		const now = at('2025-12-10T12:00:00');
		const facts = parseSessionFacts(rows, now);
		const yearly = computeYearlyActivity(facts, now);
		assert.strictEqual(yearly.daily[365].seconds, 0);
		assert.strictEqual(yearly.activeDays, 0);
		const recent = computeRecentActivity(facts, now);
		assert.strictEqual(recent.daily[29].seconds, 0);
		assert.strictEqual(recent.totalSeconds, 0);
	});

	test('should compute snapshot streaks over all sessions rather than the 366-day window', () => {
		const rows: StatsRow[] = [];
		const end = new Date(Date.UTC(2025, 11, 10));
		for (let offset = 399; offset >= 0; offset -= 1) {
			const date = new Date(end.getTime() - offset * 86_400_000);
			const dateKey = date.toISOString().slice(0, 10);
			rows.push(row(`${dateKey}T10:00:00`, `${dateKey}T11:00:00`));
		}
		const yearly = computeYearlyActivity(parseSessionFacts(rows, at(NOW)), at(NOW));
		assert.strictEqual(yearly.daily.length, 366);
		assert.deepStrictEqual(yearly.streaks, { current: 400, max: 400 });
	});

	test('should skip malformed, out-of-range and oversized rows without throwing', () => {
		const rows: StatsRow[] = [
			row('not-a-date', '2025-12-10T10:00:00'),
			row('0100-01-01T00:00:00', '0100-01-01T00:10:00'),
			row('9999-01-01T00:00:00', '9999-01-01T00:10:00'),
			row('0500-01-01T00:00:00', '9999-01-01T00:00:00'),
			row('2025-12-01T00:00:00', '2025-12-10T00:00:00'),
			row('2025-12-10T12:00:00', '2025-12-10T12:00:00'),
			row('2025-12-10T10:00:00', '2025-12-10T10:10:00'),
			row('2025-12-10T11:00:00.900', '2025-12-10T11:00:02.400'),
		];
		const now = at(NOW);
		const facts = parseSessionFacts(rows, now);
		assert.strictEqual(facts.length, 2);
		assert.deepStrictEqual(computeSummary(facts, now), {
			today: 601,
			dailyAverage: 601,
			thisWeek: 601,
			thisMonth: 601,
			thisYear: 601,
			total: 601,
		});
	});

	test('should keep merge-based views consistent with the summary total', () => {
		const rows: StatsRow[] = [
			row('2025-12-09T23:00:00', '2025-12-10T01:00:00'),
			row('2025-12-10T00:30:00', '2025-12-10T01:30:00'),
			row('2025-12-10T10:00:00', '2025-12-10T10:20:00'),
		];
		const now = at(NOW);
		const snapshot = computeStatsSnapshot(rows, now);
		assert.strictEqual(snapshot.summary.total, 10200);
		const dailySum = snapshot.yearlyActivity.daily.reduce((sum, point) => sum + point.seconds, 0);
		assert.strictEqual(dailySum, snapshot.summary.total);
		const timeOfDaySum = snapshot.timeOfDay.reduce((sum, entry) => sum + entry.seconds, 0);
		assert.strictEqual(timeOfDaySum, snapshot.summary.total);
	});

	test('should return an empty snapshot for no rows', () => {
		const snapshot = computeStatsSnapshot([], at(NOW));
		assert.deepStrictEqual(snapshot.summary, {
			today: 0,
			dailyAverage: 0,
			thisWeek: 0,
			thisMonth: 0,
			thisYear: 0,
			total: 0,
		});
		assert.strictEqual(snapshot.yearlyActivity.activeDays, 0);
		assert.deepStrictEqual(snapshot.yearlyActivity.streaks, { current: 0, max: 0 });
		assert.strictEqual(snapshot.recentActivity.totalSeconds, 0);
		assert.strictEqual(snapshot.recentActivity.daily.length, 30);
		assert.deepStrictEqual(snapshot.weekHour.points, []);
		assert.strictEqual(snapshot.hourly.activeDays, 0);
		assert.strictEqual(snapshot.hourly.hours.length, 24);
		assert.deepStrictEqual(snapshot.languages, []);
		assert.deepStrictEqual(snapshot.projects, []);
		assert.deepStrictEqual(snapshot.timeOfDay, []);
	});
});
