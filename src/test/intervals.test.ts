import * as assert from 'assert';
import {
	clipIntervals,
	calculateMergedDurationMs,
	mergeIntervals,
	splitByHour,
	splitByLocalDay,
	type TimeInterval,
} from '../stats/intervals';

function wall(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number {
	return Date.UTC(year, month - 1, day, hour, minute, second);
}

function interval(startMs: number, endMs: number): TimeInterval {
	return { startMs, endMs };
}

suite('Stats intervals', () => {
	test('should merge overlapping intervals and keep adjacent ones separate', () => {
		const merged = mergeIntervals([
			interval(wall(2025, 1, 1, 10, 30), wall(2025, 1, 1, 11, 0)),
			interval(wall(2025, 1, 1, 10, 0), wall(2025, 1, 1, 10, 30)),
			interval(wall(2025, 1, 1, 10, 15), wall(2025, 1, 1, 10, 45)),
			interval(wall(2025, 1, 1, 11, 0), wall(2025, 1, 1, 11, 30)),
		]);
		assert.deepStrictEqual(merged, [
			interval(wall(2025, 1, 1, 10, 0), wall(2025, 1, 1, 11, 0)),
			interval(wall(2025, 1, 1, 11, 0), wall(2025, 1, 1, 11, 30)),
		]);
	});

	test('should drop degenerate intervals and return an empty list for empty input', () => {
		assert.deepStrictEqual(mergeIntervals([]), []);
		assert.deepStrictEqual(
			mergeIntervals([interval(wall(2025, 1, 1, 10), wall(2025, 1, 1, 10))]),
			[],
		);
	});

	test('should merge a nested interval without extending the end', () => {
		const merged = mergeIntervals([
			interval(wall(2025, 1, 1, 10), wall(2025, 1, 1, 12)),
			interval(wall(2025, 1, 1, 10, 30), wall(2025, 1, 1, 11)),
		]);
		assert.deepStrictEqual(merged, [interval(wall(2025, 1, 1, 10), wall(2025, 1, 1, 12))]);
	});

	test('should sum merged durations without counting overlaps twice', () => {
		const total = calculateMergedDurationMs([
			interval(wall(2025, 1, 1, 10), wall(2025, 1, 1, 11)),
			interval(wall(2025, 1, 1, 10, 30), wall(2025, 1, 1, 11, 30)),
		]);
		assert.strictEqual(total, 90 * 60 * 1000);
		assert.strictEqual(calculateMergedDurationMs([]), 0);
	});

	test('should clip intervals to a half-open window', () => {
		const clipped = clipIntervals(
			[
				interval(wall(2025, 1, 1, 9), wall(2025, 1, 1, 11)),
				interval(wall(2025, 1, 1, 10), wall(2025, 1, 1, 12)),
				interval(wall(2025, 1, 1, 12), wall(2025, 1, 1, 13)),
			],
			wall(2025, 1, 1, 10),
			wall(2025, 1, 1, 12),
		);
		assert.deepStrictEqual(clipped, [
			interval(wall(2025, 1, 1, 10), wall(2025, 1, 1, 11)),
			interval(wall(2025, 1, 1, 10), wall(2025, 1, 1, 12)),
		]);
		assert.deepStrictEqual(mergeIntervals(clipped), [
			interval(wall(2025, 1, 1, 10), wall(2025, 1, 1, 12)),
		]);
		assert.deepStrictEqual(
			clipIntervals([interval(wall(2025, 1, 1, 10), wall(2025, 1, 1, 11))], 20, 10),
			[],
		);
	});

	test('should split an interval across local midnight boundaries', () => {
		const segments = splitByLocalDay(
			interval(wall(2025, 12, 31, 23, 30), wall(2026, 1, 1, 0, 30)),
		);
		assert.deepStrictEqual(
			segments.map((segment) => [segment.date, segment.startMs, segment.endMs]),
			[
				['2025-12-31', wall(2025, 12, 31, 23, 30), wall(2026, 1, 1, 0, 0)],
				['2026-01-01', wall(2026, 1, 1, 0, 0), wall(2026, 1, 1, 0, 30)],
			],
		);
	});

	test('should split an interval across hour boundaries', () => {
		const segments = splitByHour(interval(wall(2025, 1, 1, 10, 45), wall(2025, 1, 1, 12, 15)));
		assert.deepStrictEqual(
			segments.map((segment) => [segment.hour, segment.startMs, segment.endMs]),
			[
				[10, wall(2025, 1, 1, 10, 45), wall(2025, 1, 1, 11, 0)],
				[11, wall(2025, 1, 1, 11, 0), wall(2025, 1, 1, 12, 0)],
				[12, wall(2025, 1, 1, 12, 0), wall(2025, 1, 1, 12, 15)],
			],
		);
	});
});
