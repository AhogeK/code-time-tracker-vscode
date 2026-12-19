import * as assert from 'assert';
import type { DailyPoint, HourlyPoint } from '../stats/models';
import {
	WEEK_HOUR_CELL_COUNT,
	buildDailyAxisLabels,
	buildDailyBars,
	buildDistributionBars,
	buildHourlyAxisLabels,
	buildHourlyBars,
	buildTimeOfDayBars,
	buildWeekHourGrid,
	buildYearCalendar,
	buildYearlySummaryText,
} from '../webview/render-model';

suite('Render model', () => {
	test('should zero-fill the 7x24 week-hour grid in chronological order', () => {
		const empty = buildWeekHourGrid([]);
		assert.strictEqual(empty.length, WEEK_HOUR_CELL_COUNT);
		assert.ok(empty.every((cell) => cell.averageSeconds === 0));
		assert.deepStrictEqual(
			{ dayOfWeek: empty[0].dayOfWeek, hour: empty[0].hour },
			{ dayOfWeek: 1, hour: 0 },
		);
		assert.deepStrictEqual(
			{ dayOfWeek: empty[167].dayOfWeek, hour: empty[167].hour },
			{ dayOfWeek: 7, hour: 23 },
		);

		const sparse = buildWeekHourGrid([{ dayOfWeek: 3, hour: 7, averageSeconds: 90 }]);
		assert.strictEqual(sparse.length, 168);
		const cell = sparse[(3 - 1) * 24 + 7];
		assert.strictEqual(cell.averageSeconds, 90);
		assert.strictEqual(cell.label, 'Wednesday 07:00 - 1m 30s');
		assert.strictEqual(sparse.filter((entry) => entry.averageSeconds > 0).length, 1);
	});

	test('should zero-fill the four time-of-day bars in fixed order', () => {
		const empty = buildTimeOfDayBars([]);
		assert.deepStrictEqual(
			empty.map((bar) => bar.name),
			['Night', 'Morning', 'Daytime', 'Evening'],
		);
		assert.deepStrictEqual(
			empty.map((bar) => bar.percentLabel),
			['0.0%', '0.0%', '0.0%', '0.0%'],
		);

		const partial = buildTimeOfDayBars([{ name: 'Daytime', seconds: 3_600 }]);
		assert.strictEqual(partial.length, 4);
		assert.deepStrictEqual(partial[2], {
			name: 'Daytime',
			rangeLabel: '12:00–17:59',
			seconds: 3_600,
			durationLabel: '1h 0m 0s',
			percentLabel: '100.0%',
		});
		assert.strictEqual(partial[0].seconds, 0);
		assert.strictEqual(partial[0].rangeLabel, '00:00–05:59');

		const mixed = buildTimeOfDayBars([
			{ name: 'Night', seconds: 1 },
			{ name: 'Morning', seconds: 3 },
		]);
		assert.strictEqual(mixed[0].percentLabel, '25.0%');
		assert.strictEqual(mixed[1].percentLabel, '75.0%');
	});

	test('should format distribution bars against their own total', () => {
		const bars = buildDistributionBars([
			{ name: 'TypeScript', seconds: 3_000 },
			{ name: '<img src=x>', seconds: 1_000 },
		]);
		assert.deepStrictEqual(bars, [
			{ name: 'TypeScript', seconds: 3_000, durationLabel: '50m 0s', percentLabel: '75.0%' },
			{ name: '<img src=x>', seconds: 1_000, durationLabel: '16m 40s', percentLabel: '25.0%' },
		]);
		assert.deepStrictEqual(buildDistributionBars([]), []);
	});

	test('should compute relative heights for daily and hourly bars', () => {
		const points: DailyPoint[] = [
			{ date: '2025-12-09', seconds: 1_800 },
			{ date: '2025-12-10', seconds: 3_600 },
			{ date: '2025-12-11', seconds: 0 },
		];
		const daily = buildDailyBars(points);
		assert.deepStrictEqual(
			daily.map((bar) => bar.heightPercent),
			[50, 100, 0],
		);
		assert.strictEqual(daily[1].durationLabel, '1h 0m 0s');
		assert.strictEqual(daily[2].durationLabel, '0s');
		assert.deepStrictEqual(buildDailyBars([]), []);

		const hours: HourlyPoint[] = [{ hour: 10, averageSeconds: 900 }];
		const hourly = buildHourlyBars(hours);
		assert.strictEqual(hourly.length, 24);
		assert.strictEqual(hourly[10].heightPercent, 100);
		assert.strictEqual(hourly[10].durationLabel, '15m 0s');
		assert.strictEqual(hourly[0].heightPercent, 0);
		assert.ok(hourly.every((bar, index) => bar.hour === index));
		assert.ok(buildHourlyBars([]).every((bar) => bar.heightPercent === 0));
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

	test('should label daily bars on cadence without crowding short series', () => {
		const points: DailyPoint[] = [];
		for (let day = 0; day < 30; day += 1) {
			const stamp = new Date(Date.UTC(2026, 10, 20 + day)).toISOString().slice(0, 10);
			points.push({ date: stamp, seconds: day === 0 ? 0 : 60 });
		}
		const labels = buildDailyAxisLabels(buildDailyBars(points));
		assert.strictEqual(labels.length, 30);
		assert.strictEqual(labels[0], '11-20');
		assert.strictEqual(labels[5], '11-25');
		assert.strictEqual(labels[25], '12-15');
		assert.strictEqual(labels[29], '');
		assert.strictEqual(labels[1], '');
		assert.strictEqual(labels[26], '');

		const short = buildDailyAxisLabels(buildDailyBars(points.slice(0, 3)));
		assert.deepStrictEqual(short, ['11-20', '', '']);
	});

	test('should label hourly bars every three hours', () => {
		const labels = buildHourlyAxisLabels();
		assert.strictEqual(labels.length, 24);
		assert.strictEqual(labels[0], '00');
		assert.strictEqual(labels[3], '03');
		assert.strictEqual(labels[21], '21');
		assert.strictEqual(labels[1], '');
		assert.strictEqual(labels[23], '');
	});
});
