import { formatCompactDuration, formatPercent } from '../common/duration';
import type {
	DailyPoint,
	DistributionEntry,
	HourlyPoint,
	StatsSnapshot,
	StreakStats,
	WeekHourPoint,
} from '../stats/models';
import { MAX_DISTRIBUTION_ENTRIES, OTHER_AGGREGATE_LABEL } from '../stats/view-snapshot';
import { normalizeProjectFilter } from './protocol';

export const DAYS_PER_WEEK = 7;
export const HOURS_PER_DAY = 24;
export const WEEK_HOUR_CELL_COUNT = DAYS_PER_WEEK * HOURS_PER_DAY;

/** Maximum number of project names the filter suggestions may hold. */
export const MAX_PROJECT_FILTER_OPTIONS = MAX_DISTRIBUTION_ENTRIES - 1;

export const TIME_OF_DAY_ORDER: readonly string[] = ['Night', 'Morning', 'Daytime', 'Evening'];
export const TIME_OF_DAY_RANGES: Readonly<Record<string, string>> = {
	Night: '00:00–05:59',
	Morning: '06:00–11:59',
	Daytime: '12:00–17:59',
	Evening: '18:00–23:59',
};

export const WEEKDAY_LABELS: readonly string[] = [
	'Monday',
	'Tuesday',
	'Wednesday',
	'Thursday',
	'Friday',
	'Saturday',
	'Sunday',
];

export const MONTH_LABELS: readonly string[] = [
	'Jan',
	'Feb',
	'Mar',
	'Apr',
	'May',
	'Jun',
	'Jul',
	'Aug',
	'Sep',
	'Oct',
	'Nov',
	'Dec',
];

export interface WeekHourCell {
	readonly dayOfWeek: number;
	readonly hour: number;
	readonly averageSeconds: number;
	readonly label: string;
}

/** Synthesizes all 168 weekday-hour cells (Mon–Sun × 00–23) with missing cells as zero. */
export function buildWeekHourGrid(points: readonly WeekHourPoint[]): WeekHourCell[] {
	const secondsByKey = new Map<string, number>();
	for (const point of points) {
		secondsByKey.set(`${point.dayOfWeek}:${point.hour}`, point.averageSeconds);
	}
	const cells: WeekHourCell[] = [];
	for (let dayOfWeek = 1; dayOfWeek <= DAYS_PER_WEEK; dayOfWeek += 1) {
		for (let hour = 0; hour < HOURS_PER_DAY; hour += 1) {
			const averageSeconds = secondsByKey.get(`${dayOfWeek}:${hour}`) ?? 0;
			const label = `${WEEKDAY_LABELS[dayOfWeek - 1]} ${String(hour).padStart(2, '0')}:00 - ${formatCompactDuration(averageSeconds)}`;
			cells.push({ dayOfWeek, hour, averageSeconds, label });
		}
	}
	return cells;
}

export interface TimeOfDayBar {
	readonly name: string;
	readonly rangeLabel: string;
	readonly seconds: number;
	readonly durationLabel: string;
	readonly percentLabel: string;
}

/** Always returns the four time-of-day buckets in Night/Morning/Daytime/Evening order. */
export function buildTimeOfDayBars(entries: readonly DistributionEntry[]): TimeOfDayBar[] {
	const byName = new Map<string, number>();
	for (const entry of entries) {
		byName.set(entry.name, (byName.get(entry.name) ?? 0) + entry.seconds);
	}
	const total = TIME_OF_DAY_ORDER.reduce((sum, name) => sum + (byName.get(name) ?? 0), 0);
	return TIME_OF_DAY_ORDER.map((name) => {
		const seconds = byName.get(name) ?? 0;
		return {
			name,
			rangeLabel: TIME_OF_DAY_RANGES[name],
			seconds,
			durationLabel: formatCompactDuration(seconds),
			percentLabel: formatPercent(seconds, total),
		};
	});
}

export interface DistributionBar {
	readonly name: string;
	readonly seconds: number;
	readonly durationLabel: string;
	readonly percentLabel: string;
}

/** Formats distribution entries (names are rendered as literal text by the webview). */
export function buildDistributionBars(entries: readonly DistributionEntry[]): DistributionBar[] {
	const total = entries.reduce((sum, entry) => sum + entry.seconds, 0);
	return entries.map((entry) => ({
		name: entry.name,
		seconds: entry.seconds,
		durationLabel: formatCompactDuration(entry.seconds),
		percentLabel: formatPercent(entry.seconds, total),
	}));
}

export interface DailyBar {
	readonly date: string;
	readonly seconds: number;
	readonly durationLabel: string;
	/** 0..100 relative to the largest value in the series (0 when the series is empty). */
	readonly heightPercent: number;
}

export const DAILY_AXIS_STEP = 5;
export const HOURLY_AXIS_STEP = 3;

export interface YearMonthTick {
	readonly column: number;
	readonly label: string;
}

export interface YearCalendar {
	/** Monday-first blank cells needed before the first date's weekday column. */
	readonly leadingBlanks: number;
	readonly cells: readonly DailyPoint[];
	/** Number of week columns (each column holds up to 7 days). */
	readonly columns: number;
	/** Month labels placed at the column where each month first appears. */
	readonly monthTicks: readonly YearMonthTick[];
}

/** Aligns the daily points to a Monday-first 7-row calendar grid using UTC date math. */
export function buildYearCalendar(points: readonly DailyPoint[]): YearCalendar {
	const first = points[0];
	let leadingBlanks = 0;
	if (first !== undefined) {
		const parsed = Date.parse(`${first.date}T00:00:00Z`);
		if (Number.isFinite(parsed)) {
			leadingBlanks = (new Date(parsed).getUTCDay() + 6) % 7;
		}
	}
	const columns = Math.ceil((leadingBlanks + points.length) / DAYS_PER_WEEK);
	const monthTicks: YearMonthTick[] = [];
	let lastMonthKey = '';
	let lastTickColumn = -1;
	for (const [index, point] of points.entries()) {
		const monthKey = point.date.slice(0, 7);
		if (monthKey === lastMonthKey) {
			continue;
		}
		lastMonthKey = monthKey;
		const label = MONTH_LABELS[Number(point.date.slice(5, 7)) - 1];
		if (label === undefined) {
			continue;
		}
		const column = Math.floor((leadingBlanks + index) / DAYS_PER_WEEK);
		if (column === lastTickColumn) {
			continue;
		}
		lastTickColumn = column;
		monthTicks.push({ column, label });
	}
	return { leadingBlanks, cells: points, columns, monthTicks };
}

function shortDateLabel(date: string): string {
	const match = /^\d{4}-(\d{2}-\d{2})$/.exec(date);
	return match?.[1] ?? date;
}

/** Axis labels for the daily bars: short dates on a fixed cadence so narrow widths never collide. */
export function buildDailyAxisLabels(bars: readonly DailyBar[], step = DAILY_AXIS_STEP): string[] {
	const safeStep = Math.max(1, Math.floor(step));
	return bars.map((bar, index) => (index % safeStep === 0 ? shortDateLabel(bar.date) : ''));
}

/** Axis labels for the 24 hourly bars: two-digit hours every step-th slot, empty otherwise. */
export function buildHourlyAxisLabels(step = HOURLY_AXIS_STEP): string[] {
	const safeStep = Math.max(1, Math.floor(step));
	const labels: string[] = [];
	for (let hour = 0; hour < HOURS_PER_DAY; hour += 1) {
		labels.push(hour % safeStep === 0 ? String(hour).padStart(2, '0') : '');
	}
	return labels;
}

/** Builds bar labels and relative heights (0–100) for a daily series. */
export function buildDailyBars(points: readonly DailyPoint[]): DailyBar[] {
	const maxSeconds = points.reduce((max, point) => (point.seconds > max ? point.seconds : max), 0);
	return points.map((point) => ({
		date: point.date,
		seconds: point.seconds,
		durationLabel: formatCompactDuration(point.seconds),
		heightPercent: maxSeconds > 0 ? Math.round((point.seconds / maxSeconds) * 1000) / 10 : 0,
	}));
}

export interface HourlyBar {
	readonly hour: number;
	readonly averageSeconds: number;
	readonly durationLabel: string;
	readonly heightPercent: number;
}

/** Always returns 24 hourly bars ordered 0..23 with relative heights. */
export function buildHourlyBars(hours: readonly HourlyPoint[]): HourlyBar[] {
	const byHour = new Map<number, number>();
	for (const point of hours) {
		byHour.set(point.hour, point.averageSeconds);
	}
	const values: number[] = [];
	for (let hour = 0; hour < HOURS_PER_DAY; hour += 1) {
		values.push(byHour.get(hour) ?? 0);
	}
	const maxSeconds = values.reduce((max, value) => (value > max ? value : max), 0);
	return values.map((averageSeconds, hour) => ({
		hour,
		averageSeconds,
		durationLabel: formatCompactDuration(averageSeconds),
		heightPercent: maxSeconds > 0 ? Math.round((averageSeconds / maxSeconds) * 1000) / 10 : 0,
	}));
}

function daysLabel(count: number): string {
	return count === 1 ? '1 day' : `${count} days`;
}

/** Yearly activity subtext including total active days (activeDays covers the 366-day window). */
export function buildYearlySummaryText(activeDays: number, streaks: StreakStats): string {
	return `Total Active Days: ${activeDays} · Max Streak: ${daysLabel(streaks.max)} · Current Streak: ${daysLabel(streaks.current)}`;
}

/** Filter state the webview renders for an incoming snapshot. */
export interface ProjectFilterState {
	/** Text of the active-filter chip, or null when no project filter is active. */
	readonly chipText: string | null;
	/** Project names offered as filter suggestions. */
	readonly options: readonly string[];
}

/**
 * Derives the filter state of a snapshot: the chip follows the filter carried by the message. An
 * unfiltered snapshot replaces the suggestions with the project names it reports; a filtered
 * snapshot only reports the selected project, so the previous suggestions stay.
 */
export function buildProjectFilterState(
	projectName: string | null,
	snapshot: StatsSnapshot,
	knownOptions: readonly string[],
): ProjectFilterState {
	return {
		chipText: projectName === null ? null : `Project: ${projectName}`,
		options: projectName === null ? collectProjectOptions(snapshot) : knownOptions,
	};
}

/**
 * Collects the project names of an unfiltered snapshot as filter suggestions, skipping the
 * distribution aggregate label, values that cannot be used as a filter and duplicates.
 */
function collectProjectOptions(snapshot: StatsSnapshot): readonly string[] {
	const options: string[] = [];
	for (const entry of snapshot.projects) {
		const name = normalizeProjectFilter(entry.name);
		if (typeof name !== 'string' || name === OTHER_AGGREGATE_LABEL || options.includes(name)) {
			continue;
		}
		if (options.length >= MAX_PROJECT_FILTER_OPTIONS) {
			break;
		}
		options.push(name);
	}
	return options;
}

/**
 * Relative heat thresholds derived from the largest value in the series. The legend reads
 * "Less … More", so absolute cut-offs (tuned for daily totals) would paint an average-per-cell
 * heatmap a single flat colour.
 */
export function buildHeatThresholds(values: readonly number[]): readonly [number, number, number] {
	let max = 0;
	for (const value of values) {
		if (Number.isFinite(value) && value > max) {
			max = value;
		}
	}
	if (max <= 0) {
		return [1, 2, 3];
	}
	return [max / 4, max / 2, (max / 4) * 3];
}

/** Buckets a duration into heat level 0 (no activity) or 1–4 for the legend ramp. */
export function heatLevel(seconds: number, thresholds: readonly [number, number, number]): number {
	if (!(seconds > 0)) {
		return 0;
	}
	if (seconds < thresholds[0]) {
		return 1;
	}
	if (seconds < thresholds[1]) {
		return 2;
	}
	if (seconds < thresholds[2]) {
		return 3;
	}
	return 4;
}

/** Copy of the empty state, aware of an active project filter. */
export interface EmptyStateCopy {
	readonly heading: string;
	readonly detail: string;
}

/**
 * Builds the empty-state copy: a filtered view must not claim that no activity was recorded at
 * all, because only the selected project is empty.
 */
export function buildEmptyStateCopy(projectName: string | null): EmptyStateCopy {
	if (projectName === null) {
		return {
			heading: 'No coding activity recorded yet',
			detail:
				'Edit files in VS Code to start tracking. Statistics appear here after the first tracked session.',
		};
	}
	return {
		heading: `No tracked activity for ${projectName}`,
		detail: 'The selected project has no tracked sessions. Clear the project filter to see every project.',
	};
}
