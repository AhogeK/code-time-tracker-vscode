import type {
	DailyPoint,
	DistributionEntry,
	HourlyPoint,
	StatsSnapshot,
	StreakStats,
	SummaryStats,
	WeekHourPoint,
	WeekdayCount,
} from './models';
import { DAY_MS, MAX_WALL_CLOCK_MS, MIN_WALL_CLOCK_MS } from './time-range';

/** Maximum entries kept in each language/project distribution for the UI transport. */
export const MAX_DISTRIBUTION_ENTRIES = 12;
/** Inclusive local days supported by the wall-clock range (1970-01-01 through 9999-12-31). */
export const MAX_STREAK_DAYS = Math.floor((MAX_WALL_CLOCK_MS - MIN_WALL_CLOCK_MS) / DAY_MS) + 1;

const MAX_NAME_LENGTH = 255;
const YEARLY_DAYS = 366;
const RECENT_DAYS = 30;
const DAYS_PER_WEEK = 7;
const HOURS_PER_DAY = 24;
const WEEK_HOUR_POINTS = DAYS_PER_WEEK * HOURS_PER_DAY;
/** Label of the aggregated entry that holds the projects beyond the distribution cap. */
export const OTHER_AGGREGATE_LABEL = 'Other';
const TIME_OF_DAY_NAMES: readonly string[] = ['Night', 'Morning', 'Daytime', 'Evening'];
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const FORBIDDEN_KEYS: readonly string[] = ['__proto__', 'constructor', 'prototype'];

/**
 * Caps a sorted distribution (seconds descending) to `MAX_DISTRIBUTION_ENTRIES`:
 * keeps the top `MAX - 1` entries and aggregates the remainder into one `Other` entry
 * (merged into an existing kept `Other` when present). Sum of seconds is preserved.
 */
function capDistribution(entries: readonly DistributionEntry[]): DistributionEntry[] {
	if (entries.length <= MAX_DISTRIBUTION_ENTRIES) {
		return [...entries];
	}
	const keepCount = MAX_DISTRIBUTION_ENTRIES - 1;
	const kept = entries.slice(0, keepCount).map((entry) => ({ name: entry.name, seconds: entry.seconds }));
	let remainder = 0;
	for (let index = keepCount; index < entries.length; index += 1) {
		remainder += entries[index].seconds;
	}
	if (remainder <= 0) {
		return kept;
	}
	const existing = kept.find((entry) => entry.name === OTHER_AGGREGATE_LABEL);
	if (existing !== undefined) {
		existing.seconds += remainder;
	} else {
		kept.push({ name: OTHER_AGGREGATE_LABEL, seconds: remainder });
	}
	// Stable sort keeps insertion order for equal seconds.
	return kept.sort((left, right) => right.seconds - left.seconds);
}

/**
 * Produces the bounded UI transport snapshot from the full P3 snapshot. Only the language and
 * project distributions are capped; every other view is already bounded by its fixed shape.
 */
export function toViewSnapshot(snapshot: StatsSnapshot): StatsSnapshot {
	return {
		summary: { ...snapshot.summary },
		yearlyActivity: {
			daily: [...snapshot.yearlyActivity.daily],
			activeDays: snapshot.yearlyActivity.activeDays,
			streaks: { ...snapshot.yearlyActivity.streaks },
		},
		recentActivity: {
			daily: [...snapshot.recentActivity.daily],
			totalSeconds: snapshot.recentActivity.totalSeconds,
		},
		weekHour: {
			points: [...snapshot.weekHour.points],
			weekdayCounts: [...snapshot.weekHour.weekdayCounts],
		},
		hourly: { hours: [...snapshot.hourly.hours], activeDays: snapshot.hourly.activeDays },
		languages: capDistribution(snapshot.languages),
		projects: capDistribution(snapshot.projects),
		timeOfDay: [...snapshot.timeOfDay],
	};
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function checkRecord(
	value: unknown,
	allowedKeys: readonly string[],
	requiredKeys: readonly string[],
): Record<string, unknown> | null {
	if (!isPlainRecord(value)) {
		return null;
	}
	for (const key of Object.keys(value)) {
		if (FORBIDDEN_KEYS.includes(key) || !allowedKeys.includes(key)) {
			return null;
		}
	}
	for (const key of requiredKeys) {
		if (!Object.prototype.hasOwnProperty.call(value, key)) {
			return null;
		}
	}
	return value;
}

function readCount(value: unknown): number | null {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function readBoundedCount(value: unknown, max: number): number | null {
	const count = readCount(value);
	return count !== null && count <= max ? count : null;
}

function readText(value: unknown, maxLength: number): string | null {
	return typeof value === 'string' && value.length <= maxLength ? value : null;
}

function readArray(value: unknown, maxLength: number): readonly unknown[] | null {
	if (!Array.isArray(value)) {
		return null;
	}
	if (value.length > maxLength) {
		return null;
	}
	for (let index = 0; index < value.length; index += 1) {
		if (!Object.prototype.hasOwnProperty.call(value, index)) {
			return null;
		}
	}
	return value;
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

function isLeapYear(year: number): boolean {
	return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function isDateText(value: string): boolean {
	const match = DATE_PATTERN.exec(value);
	if (!match) {
		return false;
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) {
		return false;
	}
	const maxDay = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
	return day <= maxDay;
}

function parseDailyPoints(value: unknown, expectedLength: number): DailyPoint[] | null {
	const entries = readArray(value, expectedLength);
	if (entries === null || entries.length !== expectedLength) {
		return null;
	}
	const points: DailyPoint[] = [];
	let previousDate = '';
	for (const entry of entries) {
		const record = checkRecord(entry, ['date', 'seconds'], ['date', 'seconds']);
		if (record === null) {
			return null;
		}
		const date = readText(record.date, 10);
		const seconds = readCount(record.seconds);
		if (date === null || seconds === null || !isDateText(date) || date <= previousDate) {
			return null;
		}
		previousDate = date;
		points.push({ date, seconds });
	}
	return points;
}

function parseStreaks(value: unknown): StreakStats | null {
	const record = checkRecord(value, ['current', 'max'], ['current', 'max']);
	if (record === null) {
		return null;
	}
	const current = readBoundedCount(record.current, MAX_STREAK_DAYS);
	const max = readBoundedCount(record.max, MAX_STREAK_DAYS);
	return current === null || max === null ? null : { current, max };
}

/** Strictly validates a `SummaryStats` value into a fresh object; returns null on any shape error. */
export function parseSummaryStats(value: unknown): SummaryStats | null {
	const keys = ['today', 'dailyAverage', 'thisWeek', 'thisMonth', 'thisYear', 'total'] as const;
	const record = checkRecord(value, keys, keys);
	if (record === null) {
		return null;
	}
	const today = readCount(record.today);
	const dailyAverage = readCount(record.dailyAverage);
	const thisWeek = readCount(record.thisWeek);
	const thisMonth = readCount(record.thisMonth);
	const thisYear = readCount(record.thisYear);
	const total = readCount(record.total);
	if (
		today === null ||
		dailyAverage === null ||
		thisWeek === null ||
		thisMonth === null ||
		thisYear === null ||
		total === null
	) {
		return null;
	}
	return { today, dailyAverage, thisWeek, thisMonth, thisYear, total };
}

function parseYearlyActivity(
	value: unknown,
): { readonly daily: readonly DailyPoint[]; readonly activeDays: number; readonly streaks: StreakStats } | null {
	const record = checkRecord(value, ['daily', 'activeDays', 'streaks'], ['daily', 'activeDays', 'streaks']);
	if (record === null) {
		return null;
	}
	const daily = parseDailyPoints(record.daily, YEARLY_DAYS);
	const activeDays = readBoundedCount(record.activeDays, YEARLY_DAYS);
	const streaks = parseStreaks(record.streaks);
	if (daily === null || activeDays === null || streaks === null) {
		return null;
	}
	return { daily, activeDays, streaks };
}

function parseRecentActivity(
	value: unknown,
): { readonly daily: readonly DailyPoint[]; readonly totalSeconds: number } | null {
	const record = checkRecord(value, ['daily', 'totalSeconds'], ['daily', 'totalSeconds']);
	if (record === null) {
		return null;
	}
	const daily = parseDailyPoints(record.daily, RECENT_DAYS);
	const totalSeconds = readCount(record.totalSeconds);
	if (daily === null || totalSeconds === null) {
		return null;
	}
	return { daily, totalSeconds };
}

function parseWeekHourPoint(value: unknown): WeekHourPoint | null {
	const record = checkRecord(value, ['dayOfWeek', 'hour', 'averageSeconds'], [
		'dayOfWeek',
		'hour',
		'averageSeconds',
	]);
	if (record === null) {
		return null;
	}
	const dayOfWeek = readCount(record.dayOfWeek);
	const hour = readCount(record.hour);
	const averageSeconds = readCount(record.averageSeconds);
	if (
		dayOfWeek === null ||
		dayOfWeek < 1 ||
		dayOfWeek > DAYS_PER_WEEK ||
		hour === null ||
		hour >= HOURS_PER_DAY ||
		averageSeconds === null
	) {
		return null;
	}
	return { dayOfWeek, hour, averageSeconds };
}

function parseWeekdayCount(value: unknown): WeekdayCount | null {
	const record = checkRecord(value, ['dayOfWeek', 'days'], ['dayOfWeek', 'days']);
	if (record === null) {
		return null;
	}
	const dayOfWeek = readCount(record.dayOfWeek);
	const days = readCount(record.days);
	if (dayOfWeek === null || dayOfWeek < 1 || dayOfWeek > DAYS_PER_WEEK || days === null) {
		return null;
	}
	return { dayOfWeek, days };
}

function parseWeekHour(value: unknown): { readonly points: readonly WeekHourPoint[]; readonly weekdayCounts: readonly WeekdayCount[] } | null {
	const record = checkRecord(value, ['points', 'weekdayCounts'], ['points', 'weekdayCounts']);
	if (record === null) {
		return null;
	}
	const rawPoints = readArray(record.points, WEEK_HOUR_POINTS);
	const rawCounts = readArray(record.weekdayCounts, DAYS_PER_WEEK);
	if (rawPoints === null || rawCounts === null) {
		return null;
	}
	const points: WeekHourPoint[] = [];
	for (const entry of rawPoints) {
		const point = parseWeekHourPoint(entry);
		if (point === null) {
			return null;
		}
		points.push(point);
	}
	const weekdayCounts: WeekdayCount[] = [];
	for (const entry of rawCounts) {
		const count = parseWeekdayCount(entry);
		if (count === null) {
			return null;
		}
		weekdayCounts.push(count);
	}
	return { points, weekdayCounts };
}

function parseHourlyPoint(value: unknown, expectedHour: number): HourlyPoint | null {
	const record = checkRecord(value, ['hour', 'averageSeconds'], ['hour', 'averageSeconds']);
	if (record === null) {
		return null;
	}
	const hour = readCount(record.hour);
	const averageSeconds = readCount(record.averageSeconds);
	if (hour !== expectedHour || averageSeconds === null) {
		return null;
	}
	return { hour, averageSeconds };
}

function parseHourly(value: unknown): { readonly hours: readonly HourlyPoint[]; readonly activeDays: number } | null {
	const record = checkRecord(value, ['hours', 'activeDays'], ['hours', 'activeDays']);
	if (record === null) {
		return null;
	}
	const rawHours = readArray(record.hours, HOURS_PER_DAY);
	const activeDays = readCount(record.activeDays);
	if (rawHours === null || rawHours.length !== HOURS_PER_DAY || activeDays === null) {
		return null;
	}
	const hours: HourlyPoint[] = [];
	for (let index = 0; index < rawHours.length; index += 1) {
		const point = parseHourlyPoint(rawHours[index], index);
		if (point === null) {
			return null;
		}
		hours.push(point);
	}
	return { hours, activeDays };
}

function parseDistributionEntry(value: unknown, allowedNames?: readonly string[]): DistributionEntry | null {
	const record = checkRecord(value, ['name', 'seconds'], ['name', 'seconds']);
	if (record === null) {
		return null;
	}
	const name = readText(record.name, MAX_NAME_LENGTH);
	const seconds = readCount(record.seconds);
	if (name === null || seconds === null) {
		return null;
	}
	if (allowedNames !== undefined && !allowedNames.includes(name)) {
		return null;
	}
	return { name, seconds };
}

function parseDistribution(
	value: unknown,
	maxEntries: number,
	allowedNames?: readonly string[],
): DistributionEntry[] | null {
	const entries = readArray(value, maxEntries);
	if (entries === null) {
		return null;
	}
	const parsed: DistributionEntry[] = [];
	for (const entry of entries) {
		const item = parseDistributionEntry(entry, allowedNames);
		if (item === null) {
			return null;
		}
		parsed.push(item);
	}
	return parsed;
}

/**
 * Strictly validates a bounded view snapshot into fresh DTOs. Fail-closed: any unknown or
 * forbidden key, non-plain prototype, wrong type/range/length returns null for the whole value.
 */
export function parseStatsSnapshot(value: unknown): StatsSnapshot | null {
	const keys = [
		'summary',
		'yearlyActivity',
		'recentActivity',
		'weekHour',
		'hourly',
		'languages',
		'projects',
		'timeOfDay',
	] as const;
	const record = checkRecord(value, keys, keys);
	if (record === null) {
		return null;
	}
	const summary = parseSummaryStats(record.summary);
	const yearlyActivity = parseYearlyActivity(record.yearlyActivity);
	const recentActivity = parseRecentActivity(record.recentActivity);
	const weekHour = parseWeekHour(record.weekHour);
	const hourly = parseHourly(record.hourly);
	const languages = parseDistribution(record.languages, MAX_DISTRIBUTION_ENTRIES);
	const projects = parseDistribution(record.projects, MAX_DISTRIBUTION_ENTRIES);
	const timeOfDay = parseDistribution(record.timeOfDay, TIME_OF_DAY_NAMES.length, TIME_OF_DAY_NAMES);
	if (
		summary === null ||
		yearlyActivity === null ||
		recentActivity === null ||
		weekHour === null ||
		hourly === null ||
		languages === null ||
		projects === null ||
		timeOfDay === null
	) {
		return null;
	}
	return {
		summary,
		yearlyActivity,
		recentActivity,
		weekHour,
		hourly,
		languages,
		projects,
		timeOfDay,
	};
}
