import * as assert from 'assert';
import {
	formatWallClock,
	parseLocalDateTime,
	periodRange,
	startOfLocalDay,
	startOfLocalMonth,
	startOfLocalWeek,
	startOfLocalYear,
	toWallClockMs,
	type TimePeriod,
} from '../stats/time-range';

/** Builds a naive local wall-clock timestamp the same way the parser does. */
function wall(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number {
	return Date.UTC(year, month - 1, day, hour, minute, second);
}

suite('Stats time range', () => {
	test('should parse stored local timestamps into wall-clock milliseconds', () => {
		assert.strictEqual(parseLocalDateTime('2025-12-08T10:30:00'), wall(2025, 12, 8, 10, 30, 0));
		assert.strictEqual(parseLocalDateTime('2025-12-08T10:30'), wall(2025, 12, 8, 10, 30, 0));
		assert.strictEqual(
			parseLocalDateTime('2025-12-08T10:30:00.5'),
			wall(2025, 12, 8, 10, 30, 0) + 500,
		);
		assert.strictEqual(parseLocalDateTime('not a timestamp'), null);
		assert.strictEqual(parseLocalDateTime('2025-02-30T00:00:00'), null);
	});

	test('should convert a real Date to naive local wall-clock milliseconds', () => {
		const wall = toWallClockMs(new Date(2025, 11, 10, 12, 34, 56, 789));
		assert.strictEqual(wall, Date.UTC(2025, 11, 10, 12, 34, 56, 789));
		assert.strictEqual(wall, parseLocalDateTime('2025-12-10T12:34:56.789'));
	});

	test('should format wall-clock milliseconds in the stored format', () => {
		assert.strictEqual(formatWallClock(wall(2025, 1, 2, 3, 4, 5)), '2025-01-02T03:04:05');
	});

	test('should compute local day boundaries across nights', () => {
		const noon = wall(2025, 12, 8, 12, 34, 56);
		assert.strictEqual(startOfLocalDay(noon), wall(2025, 12, 8));
		assert.strictEqual(startOfLocalDay(wall(2025, 12, 8)), wall(2025, 12, 8));
	});

	test('should treat Monday as the start of an ISO week', () => {
		// 2025-12-08 is a Monday; 2025-12-14 is the Sunday of the same week.
		assert.strictEqual(startOfLocalWeek(wall(2025, 12, 8, 15, 0, 0)), wall(2025, 12, 8));
		assert.strictEqual(startOfLocalWeek(wall(2025, 12, 14, 23, 59, 59)), wall(2025, 12, 8));
		// 2025-12-15 Monday starts a new week.
		assert.strictEqual(startOfLocalWeek(wall(2025, 12, 15, 0, 0, 0)), wall(2025, 12, 15));
	});

	test('should compute month and year starts including leap years', () => {
		assert.strictEqual(startOfLocalMonth(wall(2024, 2, 29, 23, 59, 59)), wall(2024, 2, 1));
		assert.strictEqual(startOfLocalYear(wall(2024, 2, 29, 12, 0, 0)), wall(2024, 1, 1));
	});

	test('should return half-open period ranges for a reference instant', () => {
		const now = wall(2025, 12, 10, 9, 30, 0);
		const expected: Record<TimePeriod, { startMs: number; endMs: number }> = {
			today: { startMs: wall(2025, 12, 10), endMs: wall(2025, 12, 11) },
			thisWeek: { startMs: wall(2025, 12, 8), endMs: wall(2025, 12, 15) },
			thisMonth: { startMs: wall(2025, 12, 1), endMs: wall(2026, 1, 1) },
			thisYear: { startMs: wall(2025, 1, 1), endMs: wall(2026, 1, 1) },
		};
		for (const period of Object.keys(expected) as TimePeriod[]) {
			assert.deepStrictEqual(periodRange(period, now), expected[period], period);
		}
	});

	test('should roll month and year ranges over December', () => {
		const now = wall(2025, 12, 31, 23, 59, 59);
		assert.deepStrictEqual(periodRange('thisMonth', now), {
			startMs: wall(2025, 12, 1),
			endMs: wall(2026, 1, 1),
		});
		assert.deepStrictEqual(periodRange('thisYear', now), {
			startMs: wall(2025, 1, 1),
			endMs: wall(2026, 1, 1),
		});
	});
});
