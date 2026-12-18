import { normalizeDisplayLanguage } from './vscode-language-display';
import {
	calculateMergedDurationMs,
	clipIntervals,
	mergeIntervals,
	splitByHour,
	splitByLocalDay,
	type TimeInterval,
} from './intervals';
import {
	DAY_MS,
	HOUR_MS,
	isSupportedWallClockMs,
	localDateKey,
	parseLocalDateTime,
	periodRange,
	startOfLocalDay,
	type TimePeriod,
} from './time-range';
import type {
	DailyPoint,
	DistributionEntry,
	HourlyStats,
	RecentActivityStats,
	SessionFact,
	StatsRow,
	StatsSnapshot,
	StreakStats,
	SummaryStats,
	WeekHourPoint,
	WeekHourStats,
	WeekdayCount,
	YearlyActivityStats,
} from './models';

/** Earliest wall-clock year accepted from stored rows. */
export const MIN_SUPPORTED_YEAR = 1970;
/** Any single stored session longer than this is treated as corrupt and skipped. */
export const MAX_SESSION_SPAN_MS = 7 * DAY_MS;
/** Upper bound for a zero-filled daily series (one leap year of dates). */
export const MAX_DAILY_RANGE_DAYS = 366;
/** Number of local dates shown by the yearly activity view (including today). */
export const YEARLY_ACTIVITY_DAYS = 366;

const TIME_OF_DAY_BUCKETS: readonly { readonly name: string; readonly startHour: number; readonly endHour: number }[] = [
	{ name: 'Night', startHour: 0, endHour: 6 },
	{ name: 'Morning', startHour: 6, endHour: 12 },
	{ name: 'Daytime', startHour: 12, endHour: 18 },
	{ name: 'Evening', startHour: 18, endHour: 24 },
];

/** Half-open local wall-clock window `[startMs, endMs)`. */
export interface StatsWindow {
	readonly startMs: number;
	readonly endMs: number;
}

function yearOf(ms: number): number {
	return new Date(ms).getUTCFullYear();
}

function secondsOf(ms: number): number {
	return Math.floor(ms / 1000);
}

function intervalsOf(facts: readonly SessionFact[]): TimeInterval[] {
	return facts.map((fact) => ({ startMs: fact.startMs, endMs: fact.endMs }));
}

function isoWeekdayOf(ms: number): number {
	const day = new Date(ms).getUTCDay(); // 0 = Sunday
	return ((day + 6) % 7) + 1;
}

/**
 * Largest-remainder apportionment mirroring server `StatsCalculator.apportion`: buckets are
 * floored, then the leftover seconds are handed out in descending full-precision order (ties keep
 * insertion order) so the bucket total equals the single full-precision total truncation.
 */
function apportion(bucketMs: ReadonlyMap<string, number>): DistributionEntry[] {
	const entries = [...bucketMs.entries()].map(([name, ms]) => ({
		name,
		ms,
		seconds: secondsOf(ms),
	}));
	const fullTotal = secondsOf(entries.reduce((sum, entry) => sum + entry.ms, 0));
	const flooredSum = entries.reduce((sum, entry) => sum + entry.seconds, 0);
	const remainder = fullTotal - flooredSum;
	if (remainder > 0 && entries.length > 0) {
		const order = entries
			.map((entry, index) => ({ entry, index }))
			.sort((left, right) => right.entry.ms - left.entry.ms || left.index - right.index);
		for (let index = 0; index < remainder; index += 1) {
			order[index % order.length].entry.seconds += 1;
		}
	}
	return entries
		.filter((entry) => entry.seconds > 0)
		.map((entry) => ({ name: entry.name, seconds: entry.seconds }))
		.sort((left, right) => right.seconds - left.seconds);
}

/**
 * Validates raw rows into session facts. Invalid, degenerate, out-of-window or oversized rows
 * are skipped silently; this function never throws for a bad row.
 */
export function parseSessionFacts(rows: readonly StatsRow[], nowMs: number): SessionFact[] {
	const maxYear = yearOf(nowMs) + 1;
	const facts: SessionFact[] = [];
	for (const row of rows) {
		const startMs = parseLocalDateTime(row.startTime);
		const endMs = parseLocalDateTime(row.endTime);
		if (startMs === null || endMs === null || endMs <= startMs) {
			continue;
		}
		if (endMs - startMs > MAX_SESSION_SPAN_MS) {
			continue;
		}
		const startYear = yearOf(startMs);
		const endYear = yearOf(endMs);
		if (
			startYear < MIN_SUPPORTED_YEAR ||
			startYear > maxYear ||
			endYear < MIN_SUPPORTED_YEAR ||
			endYear > maxYear
		) {
			continue;
		}
		facts.push({
			startMs,
			endMs,
			projectName: row.projectName,
			language: row.language,
			sessionUuid: row.sessionUuid ?? '',
		});
	}
	facts.sort((left, right) => {
		if (left.startMs !== right.startMs) {
			return left.startMs - right.startMs;
		}
		if (left.endMs !== right.endMs) {
			return left.endMs - right.endMs;
		}
		if (left.projectName !== right.projectName) {
			return left.projectName < right.projectName ? -1 : 1;
		}
		if (left.language !== right.language) {
			return left.language < right.language ? -1 : 1;
		}
		if (left.sessionUuid !== right.sessionUuid) {
			return left.sessionUuid < right.sessionUuid ? -1 : 1;
		}
		return 0;
	});
	return facts;
}

/** Period summary in seconds; merge-based so concurrent windows never double count. */
export function computeSummary(facts: readonly SessionFact[], nowMs: number): SummaryStats {
	const intervals = intervalsOf(facts);
	if (intervals.length === 0) {
		return { today: 0, dailyAverage: 0, thisWeek: 0, thisMonth: 0, thisYear: 0, total: 0 };
	}
	const total = secondsOf(calculateMergedDurationMs(intervals));
	const periodSeconds = (period: TimePeriod): number => {
		const range = periodRange(period, nowMs);
		return secondsOf(calculateMergedDurationMs(clipIntervals(intervals, range.startMs, range.endMs)));
	};
	let earliestStart = facts[0].startMs;
	for (const fact of facts) {
		if (fact.startMs < earliestStart) {
			earliestStart = fact.startMs;
		}
	}
	const daysSinceFirst = Math.max(
		1,
		Math.floor((startOfLocalDay(nowMs) - startOfLocalDay(earliestStart)) / DAY_MS) + 1,
	);
	return {
		today: periodSeconds('today'),
		dailyAverage: Math.floor(total / daysSinceFirst),
		thisWeek: periodSeconds('thisWeek'),
		thisMonth: periodSeconds('thisMonth'),
		thisYear: periodSeconds('thisYear'),
		total,
	};
}

/**
 * Zero-filled daily activity over the local dates touched by `range` (half-open). Intervals are
 * clipped to `range` itself: the first and last days only count the overlap inside the requested
 * window. The output is bounded to `MAX_DAILY_RANGE_DAYS`; merged intervals split at local
 * midnight and each day is truncated to seconds once (server heatmap semantics).
 */
export function computeDailyActivity(facts: readonly SessionFact[], range: StatsWindow): DailyPoint[] {
	if (range.endMs <= range.startMs) {
		return [];
	}
	const startDay = startOfLocalDay(range.startMs);
	const lastDateDay = startOfLocalDay(range.endMs - 1);
	const lastDay = Math.min(lastDateDay, startDay + (MAX_DAILY_RANGE_DAYS - 1) * DAY_MS);
	const endExclusive = lastDay + DAY_MS;
	const merged = mergeIntervals(
		clipIntervals(
			intervalsOf(facts),
			Math.max(startDay, range.startMs),
			Math.min(endExclusive, range.endMs),
		),
	);
	const byDay = new Map<string, number>();
	for (const interval of merged) {
		for (const segment of splitByLocalDay(interval)) {
			byDay.set(segment.date, (byDay.get(segment.date) ?? 0) + (segment.endMs - segment.startMs));
		}
	}
	const daily: DailyPoint[] = [];
	for (let day = startDay; day <= lastDay; day += DAY_MS) {
		const date = localDateKey(day);
		daily.push({ date, seconds: secondsOf(byDay.get(date) ?? 0) });
	}
	return daily;
}

function streaksOfIntervals(intervals: readonly TimeInterval[], nowMs: number): StreakStats {
	const merged = mergeIntervals(intervals);
	const activeDays = new Set<number>();
	for (const interval of merged) {
		for (const segment of splitByLocalDay(interval)) {
			if (segment.endMs > segment.startMs) {
				activeDays.add(startOfLocalDay(segment.startMs));
			}
		}
	}
	if (activeDays.size === 0) {
		return { current: 0, max: 0 };
	}
	const today = startOfLocalDay(nowMs);
	const yesterday = today - DAY_MS;
	let cursor: number | undefined = activeDays.has(today)
		? today
		: activeDays.has(yesterday)
			? yesterday
			: undefined;
	let current = 0;
	while (cursor !== undefined && activeDays.has(cursor)) {
		current += 1;
		cursor -= DAY_MS;
	}
	const sortedDays = [...activeDays].sort((left, right) => left - right);
	let max = 1;
	let run = 1;
	for (let index = 1; index < sortedDays.length; index += 1) {
		run = sortedDays[index] - sortedDays[index - 1] === DAY_MS ? run + 1 : 1;
		if (run > max) {
			max = run;
		}
	}
	return { current, max };
}

/** Current and maximum consecutive coding days over the given facts. */
export function computeStreaks(facts: readonly SessionFact[], nowMs: number): StreakStats {
	return streaksOfIntervals(intervalsOf(facts), nowMs);
}

/**
 * Trailing `YEARLY_ACTIVITY_DAYS` local dates ending today (zero-filled, intervals clipped at
 * `nowMs`), plus streaks over all sessions (server semantics: streaks are not windowed).
 */
export function computeYearlyActivity(facts: readonly SessionFact[], nowMs: number): YearlyActivityStats {
	const todayStart = startOfLocalDay(nowMs);
	const startMs = todayStart - (YEARLY_ACTIVITY_DAYS - 1) * DAY_MS;
	// +1 ms keeps today's zero-filled point when nowMs is exactly local midnight.
	const endMs = Math.max(nowMs, todayStart + 1);
	const daily = computeDailyActivity(facts, { startMs, endMs });
	const activeDays = daily.filter((point) => point.seconds > 0).length;
	return { daily, activeDays, streaks: streaksOfIntervals(intervalsOf(facts), nowMs) };
}

/** Last 30 local dates ending today (zero-filled), intervals clipped at `nowMs`. */
export function computeRecentActivity(facts: readonly SessionFact[], nowMs: number): RecentActivityStats {
	const todayStart = startOfLocalDay(nowMs);
	const startMs = todayStart - 29 * DAY_MS;
	const daily = computeDailyActivity(facts, {
		startMs,
		endMs: Math.max(nowMs, todayStart + 1),
	});
	return {
		daily,
		totalSeconds: daily.reduce((sum, point) => sum + point.seconds, 0),
	};
}

function weekdayCountsInclusive(startDay: number, endDay: number): WeekdayCount[] {
	const days = Math.floor((endDay - startDay) / DAY_MS) + 1;
	if (days <= 0) {
		return [];
	}
	const base = Math.floor(days / 7);
	const remainder = days % 7;
	const startWeekday = isoWeekdayOf(startDay);
	const counts: WeekdayCount[] = [];
	for (let dayOfWeek = 1; dayOfWeek <= 7; dayOfWeek += 1) {
		const offset = (dayOfWeek - startWeekday + 7) % 7;
		const value = base + (offset < remainder ? 1 : 0);
		if (value > 0) {
			counts.push({ dayOfWeek, days: value });
		}
	}
	return counts;
}

/**
 * Union of merged intervals with touching (adjacent) intervals joined, matching the server's
 * mergeOverlapping; week-hour cells truncate slices individually, so adjacency matters here.
 */
function mergeAdjacentIntervals(intervals: readonly TimeInterval[]): TimeInterval[] {
	const joined: TimeInterval[] = [];
	for (const interval of mergeIntervals(intervals)) {
		const last = joined[joined.length - 1];
		if (last !== undefined && interval.startMs === last.endMs) {
			joined[joined.length - 1] = { startMs: last.startMs, endMs: interval.endMs };
		} else {
			joined.push(interval);
		}
	}
	return joined;
}

/**
 * Adds whole-second hour-slice durations of `interval` to a weekday-hour accumulator. A leading
 * partial hour is truncated once, full 7-day blocks each contribute one full hour (3600 s) to
 * every weekday-hour pair, and the under-7-day tail is sliced hour by hour (at most 169 slices
 * per interval), so arbitrarily long merged unions stay constant-memory.
 */
function accumulateWeekHourCellSeconds(
	interval: TimeInterval,
	add: (dayOfWeek: number, hour: number, seconds: number) => void,
): void {
	let cursor = interval.startMs;
	const end = interval.endMs;
	const alignedStart = Math.ceil(cursor / HOUR_MS) * HOUR_MS;
	if (alignedStart > cursor) {
		const boundary = Math.min(end, alignedStart);
		const seconds = secondsOf(boundary - cursor);
		if (seconds > 0) {
			add(isoWeekdayOf(cursor), new Date(cursor).getUTCHours(), seconds);
		}
		cursor = boundary;
	}
	const weekMs = 7 * DAY_MS;
	if (end - cursor >= weekMs) {
		const fullWeeks = Math.floor((end - cursor) / weekMs);
		const seconds = fullWeeks * 3600;
		for (let dayOfWeek = 1; dayOfWeek <= 7; dayOfWeek += 1) {
			for (let hour = 0; hour < 24; hour += 1) {
				add(dayOfWeek, hour, seconds);
			}
		}
		cursor += fullWeeks * weekMs;
	}
	while (cursor < end) {
		const slotEnd = Math.min(end, cursor + HOUR_MS);
		const seconds = secondsOf(slotEnd - cursor);
		if (seconds > 0) {
			add(isoWeekdayOf(cursor), new Date(cursor).getUTCHours(), seconds);
		}
		cursor = slotEnd;
	}
}

/**
 * Weekday-hour heatmap (merge + average): merged intervals clipped to the inclusive window are
 * sliced at hour boundaries; each hour slice is truncated to whole seconds and added to its cell;
 * a cell's average divides by the number of occurrences of that weekday in the window.
 *
 * Default window: first merged start local date through last merged end minus 1 ms local date
 * (the sessions' own date span; not capped). Explicit windows are also uncapped. Weekday counts
 * are computed arithmetically and cells with whole-week arithmetic, so long spans are O(1).
 * Cells are included when their accumulated seconds are positive (even if the average floors to 0).
 */
export function computeWeekHourDistribution(
	facts: readonly SessionFact[],
	range?: StatsWindow,
): WeekHourStats {
	const merged = mergeAdjacentIntervals(intervalsOf(facts));
	let windowStart: number;
	let windowEndExclusive: number;
	if (range !== undefined) {
		if (range.endMs <= range.startMs) {
			return { points: [], weekdayCounts: [] };
		}
		windowStart = startOfLocalDay(range.startMs);
		windowEndExclusive = startOfLocalDay(range.endMs - 1) + DAY_MS;
	} else {
		if (merged.length === 0) {
			return { points: [], weekdayCounts: [] };
		}
		let earliest = merged[0].startMs;
		let latest = merged[0].endMs;
		for (const interval of merged) {
			if (interval.startMs < earliest) {
				earliest = interval.startMs;
			}
			if (interval.endMs > latest) {
				latest = interval.endMs;
			}
		}
		windowStart = startOfLocalDay(earliest);
		windowEndExclusive = startOfLocalDay(latest - 1) + DAY_MS;
	}
	const counts = weekdayCountsInclusive(windowStart, windowEndExclusive - 1);
	const countByWeekday = new Map<number, number>();
	for (const count of counts) {
		countByWeekday.set(count.dayOfWeek, count.days);
	}
	const cellSeconds = new Map<string, { dayOfWeek: number; hour: number; seconds: number }>();
	const addToCell = (dayOfWeek: number, hour: number, seconds: number): void => {
		const key = `${dayOfWeek}:${hour}`;
		const existing = cellSeconds.get(key);
		if (existing === undefined) {
			cellSeconds.set(key, { dayOfWeek, hour, seconds });
		} else {
			existing.seconds += seconds;
		}
	};
	for (const interval of clipIntervals(merged, windowStart, windowEndExclusive)) {
		accumulateWeekHourCellSeconds(interval, addToCell);
	}
	const points: WeekHourPoint[] = [];
	for (const cell of cellSeconds.values()) {
		if (cell.seconds <= 0) {
			continue;
		}
		const days = Math.max(1, countByWeekday.get(cell.dayOfWeek) ?? 1);
		points.push({
			dayOfWeek: cell.dayOfWeek,
			hour: cell.hour,
			averageSeconds: Math.floor(cell.seconds / days),
		});
	}
	points.sort((left, right) =>
		left.dayOfWeek !== right.dayOfWeek ? left.dayOfWeek - right.dayOfWeek : left.hour - right.hour,
	);
	return { points, weekdayCounts: counts };
}

/**
 * Overall hourly averages (raw accumulation): each session's own duration is sliced at hour
 * boundaries, each slice truncated to whole seconds and summed; averages divide by the number of
 * active days (days whose accumulated whole seconds are positive).
 */
export function computeHourlyDistribution(
	facts: readonly SessionFact[],
	range?: StatsWindow,
): HourlyStats {
	const hourSeconds = new Array<number>(24).fill(0);
	const daySeconds = new Map<string, number>();
	for (const fact of facts) {
		const startMs = range === undefined ? fact.startMs : Math.max(fact.startMs, range.startMs);
		const endMs = range === undefined ? fact.endMs : Math.min(fact.endMs, range.endMs);
		if (endMs <= startMs) {
			continue;
		}
		for (const segment of splitByHour({ startMs, endMs })) {
			const seconds = secondsOf(segment.endMs - segment.startMs);
			if (seconds <= 0) {
				continue;
			}
			hourSeconds[segment.hour] += seconds;
			const date = localDateKey(segment.startMs);
			daySeconds.set(date, (daySeconds.get(date) ?? 0) + seconds);
		}
	}
	let activeDays = 0;
	for (const seconds of daySeconds.values()) {
		if (seconds > 0) {
			activeDays += 1;
		}
	}
	const hours = [];
	for (let hour = 0; hour < 24; hour += 1) {
		hours.push({
			hour,
			averageSeconds: activeDays === 0 ? 0 : Math.floor(hourSeconds[hour] / activeDays),
		});
	}
	return { hours, activeDays };
}

/** Language distribution: raw session accumulation by display-normalized bucket, apportioned. */
export function computeLanguageDistribution(facts: readonly SessionFact[]): DistributionEntry[] {
	const byBucket = new Map<string, number>();
	for (const fact of facts) {
		const bucket = normalizeDisplayLanguage(fact.language);
		byBucket.set(bucket, (byBucket.get(bucket) ?? 0) + (fact.endMs - fact.startMs));
	}
	return apportion(byBucket);
}

/** Project distribution: raw session accumulation by raw project name, apportioned. */
export function computeProjectDistribution(facts: readonly SessionFact[]): DistributionEntry[] {
	const byName = new Map<string, number>();
	for (const fact of facts) {
		byName.set(fact.projectName, (byName.get(fact.projectName) ?? 0) + (fact.endMs - fact.startMs));
	}
	return apportion(byName);
}

function timeOfDayIndexForHour(hour: number): number {
	if (hour < 6) {
		return 0;
	}
	if (hour < 12) {
		return 1;
	}
	if (hour < 18) {
		return 2;
	}
	return 3;
}

/** Time-of-day distribution: merge first, slice at 00/06/12/18, then apportion. */
export function computeTimeOfDayDistribution(facts: readonly SessionFact[]): DistributionEntry[] {
	const merged = mergeIntervals(intervalsOf(facts));
	const bucketMs = new Map<string, number>();
	for (const bucket of TIME_OF_DAY_BUCKETS) {
		bucketMs.set(bucket.name, 0);
	}
	for (const interval of merged) {
		let cursor = interval.startMs;
		while (cursor < interval.endMs) {
			const dayStart = startOfLocalDay(cursor);
			const dayEnd = dayStart + DAY_MS;
			if (cursor === dayStart && interval.endMs >= dayEnd) {
				// Whole local days contribute the same 6 h to every bucket; add them in one step.
				const fullDays = Math.floor((interval.endMs - dayStart) / DAY_MS);
				const contribution = fullDays * 6 * HOUR_MS;
				for (const bucket of TIME_OF_DAY_BUCKETS) {
					bucketMs.set(bucket.name, (bucketMs.get(bucket.name) ?? 0) + contribution);
				}
				cursor = dayStart + fullDays * DAY_MS;
				continue;
			}
			const hour = new Date(cursor).getUTCHours();
			const bucketIndex = timeOfDayIndexForHour(hour);
			const boundary = bucketIndex === 3 ? dayEnd : dayStart + (bucketIndex + 1) * 6 * HOUR_MS;
			const sliceEnd = Math.min(interval.endMs, boundary);
			const name = TIME_OF_DAY_BUCKETS[bucketIndex].name;
			bucketMs.set(name, (bucketMs.get(name) ?? 0) + (sliceEnd - cursor));
			cursor = sliceEnd;
		}
	}
	return apportion(bucketMs);
}

/** Computes every local statistics view from raw session rows. */
export function computeStatsSnapshot(rows: readonly StatsRow[], nowMs: number): StatsSnapshot {
	if (!isSupportedWallClockMs(nowMs)) {
		throw new RangeError('nowMs is outside the supported 1970..9999 wall-clock range');
	}
	const facts = parseSessionFacts(rows, nowMs);
	return {
		summary: computeSummary(facts, nowMs),
		yearlyActivity: computeYearlyActivity(facts, nowMs),
		recentActivity: computeRecentActivity(facts, nowMs),
		weekHour: computeWeekHourDistribution(facts),
		hourly: computeHourlyDistribution(facts),
		languages: computeLanguageDistribution(facts),
		projects: computeProjectDistribution(facts),
		timeOfDay: computeTimeOfDayDistribution(facts),
	};
}
