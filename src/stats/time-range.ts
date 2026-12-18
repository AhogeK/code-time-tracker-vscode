/**
 * Local wall-clock time helpers for statistics.
 *
 * Stored session timestamps are naive local date-times (`YYYY-MM-DDTHH:mm:ss`). Statistics treat
 * them as a timezone-free wall clock, mirroring the JetBrains plugin's `LocalDateTime` arithmetic:
 * every value is represented as milliseconds on a fixed day-length timeline built with
 * `Date.UTC` on the parsed wall-clock components. No timezone offset or DST rule is involved, so
 * boundaries are identical on every machine.
 */

export type TimePeriod = 'today' | 'thisWeek' | 'thisMonth' | 'thisYear';

export interface WallTimeRange {
	readonly startMs: number;
	readonly endMs: number;
}

/** Milliseconds in one naive wall-clock day (no DST adjustment by construction). */
export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;

const LOCAL_DATE_TIME_PATTERN =
	/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?$/;

function pad(value: number): string {
	return String(value).padStart(2, '0');
}

/**
 * Parses a stored local date-time into wall-clock milliseconds.
 *
 * Accepts the plugin variants `YYYY-MM-DDTHH:mm[:ss[.fraction]]`. Sub-second digits are truncated
 * to milliseconds. Returns null for malformed or impossible calendar values.
 */
export function parseLocalDateTime(value: string): number | null {
	const match = LOCAL_DATE_TIME_PATTERN.exec(value);
	if (!match) {
		return null;
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const hour = Number(match[4]);
	const minute = Number(match[5]);
	const second = match[6] === undefined ? 0 : Number(match[6]);
	const millisecond =
		match[7] === undefined ? 0 : Number(match[7].slice(0, 3).padEnd(3, '0'));
	if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59 || day < 1) {
		return null;
	}
	const check = new Date(Date.UTC(year, month - 1, day));
	if (
		check.getUTCFullYear() !== year ||
		check.getUTCMonth() !== month - 1 ||
		check.getUTCDate() !== day
	) {
		return null;
	}
	return Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
}

/**
 * Converts a JavaScript Date (a real instant) into naive local wall-clock milliseconds using the
 * host's local calendar fields. Statistics entry points must receive this value, never Date.now().
 */
export function toWallClockMs(date: Date): number {
	return Date.UTC(
		date.getFullYear(),
		date.getMonth(),
		date.getDate(),
		date.getHours(),
		date.getMinutes(),
		date.getSeconds(),
		date.getMilliseconds(),
	);
}

/** Formats wall-clock milliseconds in the stored local format (seconds precision). */
export function formatWallClock(ms: number): string {
	const date = new Date(ms);
	return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

/** Local calendar date key (`YYYY-MM-DD`) of a wall-clock instant. */
export function localDateKey(ms: number): string {
	const date = new Date(ms);
	return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Start of the local day containing the instant. */
export function startOfLocalDay(ms: number): number {
	const date = new Date(ms);
	return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** Start of the ISO-8601 week (Monday 00:00) containing the instant. */
export function startOfLocalWeek(ms: number): number {
	const dayStart = startOfLocalDay(ms);
	const weekDay = new Date(dayStart).getUTCDay(); // 0 = Sunday .. 6 = Saturday
	const daysSinceMonday = (weekDay + 6) % 7;
	return dayStart - daysSinceMonday * DAY_MS;
}

/** Start of the local month containing the instant. */
export function startOfLocalMonth(ms: number): number {
	const date = new Date(ms);
	return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

/** Start of the local year containing the instant. */
export function startOfLocalYear(ms: number): number {
	const date = new Date(ms);
	return Date.UTC(date.getUTCFullYear(), 0, 1);
}

/** Half-open `[start, end)` range of the requested period relative to `nowMs`. */
export function periodRange(period: TimePeriod, nowMs: number): WallTimeRange {
	switch (period) {
		case 'today': {
			const start = startOfLocalDay(nowMs);
			return { startMs: start, endMs: start + DAY_MS };
		}
		case 'thisWeek': {
			const start = startOfLocalWeek(nowMs);
			return { startMs: start, endMs: start + 7 * DAY_MS };
		}
		case 'thisMonth': {
			const date = new Date(nowMs);
			const year = date.getUTCFullYear();
			const month = date.getUTCMonth();
			return { startMs: Date.UTC(year, month, 1), endMs: Date.UTC(year, month + 1, 1) };
		}
		case 'thisYear': {
			const year = new Date(nowMs).getUTCFullYear();
			return { startMs: Date.UTC(year, 0, 1), endMs: Date.UTC(year + 1, 0, 1) };
		}
	}
}
