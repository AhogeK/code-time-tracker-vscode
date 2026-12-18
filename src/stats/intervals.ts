import { DAY_MS, HOUR_MS, localDateKey, startOfLocalDay } from './time-range';

/** Half-open local wall-clock interval `[startMs, endMs)`. */
export interface TimeInterval {
	readonly startMs: number;
	readonly endMs: number;
}

export interface DaySegment {
	readonly date: string;
	readonly startMs: number;
	readonly endMs: number;
}

export interface HourSegment {
	readonly hour: number;
	readonly startMs: number;
	readonly endMs: number;
}

/**
 * Merges overlapping intervals into sorted disjoint intervals (union).
 *
 * Degenerate intervals (`end <= start`) are ignored. Adjacent intervals stay separate, matching
 * the reference plugin's strict `start < currentEnd` merge condition; the union duration is the
 * same either way.
 */
export function mergeIntervals(intervals: readonly TimeInterval[]): TimeInterval[] {
	const valid = intervals.filter((interval) => interval.endMs > interval.startMs);
	if (valid.length === 0) {
		return [];
	}
	const sorted = [...valid].sort((left, right) =>
		left.startMs !== right.startMs ? left.startMs - right.startMs : left.endMs - right.endMs,
	);
	const merged: TimeInterval[] = [];
	let currentStart = sorted[0].startMs;
	let currentEnd = sorted[0].endMs;
	for (let index = 1; index < sorted.length; index += 1) {
		const next = sorted[index];
		if (next.startMs < currentEnd) {
			if (next.endMs > currentEnd) {
				currentEnd = next.endMs;
			}
		} else {
			merged.push({ startMs: currentStart, endMs: currentEnd });
			currentStart = next.startMs;
			currentEnd = next.endMs;
		}
	}
	merged.push({ startMs: currentStart, endMs: currentEnd });
	return merged;
}

/** Total union duration in milliseconds (overlaps counted once). */
export function calculateMergedDurationMs(intervals: readonly TimeInterval[]): number {
	return mergeIntervals(intervals).reduce(
		(total, interval) => total + (interval.endMs - interval.startMs),
		0,
	);
}

/** Clips intervals to the half-open window `[rangeStartMs, rangeEndMs)`. */
export function clipIntervals(
	intervals: readonly TimeInterval[],
	rangeStartMs: number,
	rangeEndMs: number,
): TimeInterval[] {
	if (rangeEndMs <= rangeStartMs) {
		return [];
	}
	const clipped: TimeInterval[] = [];
	for (const interval of intervals) {
		const startMs = Math.max(interval.startMs, rangeStartMs);
		const endMs = Math.min(interval.endMs, rangeEndMs);
		if (endMs > startMs) {
			clipped.push({ startMs, endMs });
		}
	}
	return clipped;
}

/** Splits one interval into per-local-day segments. */
export function splitByLocalDay(interval: TimeInterval): DaySegment[] {
	const segments: DaySegment[] = [];
	let cursor = interval.startMs;
	while (cursor < interval.endMs) {
		const dayStart = startOfLocalDay(cursor);
		const segmentEnd = Math.min(interval.endMs, dayStart + DAY_MS);
		if (segmentEnd > cursor) {
			segments.push({ date: localDateKey(cursor), startMs: cursor, endMs: segmentEnd });
		}
		cursor = segmentEnd;
	}
	return segments;
}

/** Splits one interval into per-hour segments (hour of the local wall clock). */
export function splitByHour(interval: TimeInterval): HourSegment[] {
	const segments: HourSegment[] = [];
	let cursor = interval.startMs;
	while (cursor < interval.endMs) {
		const hourStart = Math.floor(cursor / HOUR_MS) * HOUR_MS;
		const segmentEnd = Math.min(interval.endMs, hourStart + HOUR_MS);
		if (segmentEnd > cursor) {
			segments.push({
				hour: new Date(cursor).getUTCHours(),
				startMs: cursor,
				endMs: segmentEnd,
			});
		}
		cursor = segmentEnd;
	}
	return segments;
}
