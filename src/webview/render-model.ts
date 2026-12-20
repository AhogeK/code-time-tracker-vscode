import { formatCompactDuration, formatPercent } from '../common/duration';
import type {
	DailyPoint,
	DistributionEntry,
	HourlyPoint,
	StatsSnapshot,
	StreakStats,
	WeekHourPoint,
} from '../stats/models';
import { normalizeProjectFilter } from './protocol';

export const DAYS_PER_WEEK = 7;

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

/** Bar lengths scale to the longest row so rank 1 fills the track (ctt-web ranked lists). */
function barPercentFor(seconds: number, longest: number): number {
	if (longest <= 0 || seconds <= 0) {
		return 0;
	}
	return Math.max(0, Math.min(100, (seconds / longest) * 100));
}

export interface TimeOfDayBar {
	readonly name: string;
	readonly rangeLabel: string;
	readonly seconds: number;
	readonly durationLabel: string;
	readonly percentLabel: string;
	readonly barPercent: number;
}

/** Always returns the four time-of-day buckets in Night/Morning/Daytime/Evening order. */
export function buildTimeOfDayBars(entries: readonly DistributionEntry[]): TimeOfDayBar[] {
	const byName = new Map<string, number>();
	for (const entry of entries) {
		byName.set(entry.name, (byName.get(entry.name) ?? 0) + entry.seconds);
	}
	const total = TIME_OF_DAY_ORDER.reduce((sum, name) => sum + (byName.get(name) ?? 0), 0);
	const longest = Math.max(0, ...TIME_OF_DAY_ORDER.map((name) => byName.get(name) ?? 0));
	return TIME_OF_DAY_ORDER.map((name) => {
		const seconds = byName.get(name) ?? 0;
		return {
			name,
			rangeLabel: TIME_OF_DAY_RANGES[name],
			seconds,
			durationLabel: formatCompactDuration(seconds),
			percentLabel: formatPercent(seconds, total),
			barPercent: barPercentFor(seconds, longest),
		};
	});
}

/** Shares below this fold into one aggregate row whose tooltip names every folded entry. */
export const FOLDED_TAIL_MIN_PERCENT = 0.1;
export const FOLDED_AGGREGATE_LABEL = 'Others';

export interface FoldedEntry {
	readonly name: string;
	readonly percentLabel: string;
}

export interface DistributionBar {
	readonly name: string;
	readonly seconds: number;
	readonly durationLabel: string;
	readonly percentLabel: string;
	readonly barPercent: number;
	readonly folded: readonly FoldedEntry[];
}

/**
 * Builds ranked categorical rows: entries at or above 0.1% stay individual rows, the
 * negligible tail folds into one `Others` row that carries its folded entries for hover and
 * accessible text. Bar lengths scale to the longest entry (folded sum included) rather than
 * to the total, so small rows remain readable.
 */
export function buildDistributionBars(entries: readonly DistributionEntry[]): DistributionBar[] {
	const total = entries.reduce((sum, entry) => sum + entry.seconds, 0);
	if (total <= 0) {
		return [];
	}
	const longest = Math.max(0, ...entries.map((entry) => entry.seconds));
	const above: DistributionEntry[] = [];
	const below: DistributionEntry[] = [];
	for (const entry of entries) {
		if ((entry.seconds / total) * 100 >= FOLDED_TAIL_MIN_PERCENT) {
			above.push(entry);
		} else {
			below.push(entry);
		}
	}
	const bars: DistributionBar[] = above.map((entry) => ({
		name: entry.name,
		seconds: entry.seconds,
		durationLabel: formatCompactDuration(entry.seconds),
		percentLabel: formatPercent(entry.seconds, total),
		barPercent: barPercentFor(entry.seconds, longest),
		folded: [],
	}));
	const foldedSeconds = below.reduce((sum, entry) => sum + entry.seconds, 0);
	if (foldedSeconds > 0) {
		bars.push({
			name: FOLDED_AGGREGATE_LABEL,
			seconds: foldedSeconds,
			durationLabel: formatCompactDuration(foldedSeconds),
			percentLabel: formatPercent(foldedSeconds, total),
			barPercent: barPercentFor(foldedSeconds, longest),
			folded: below.map((entry) => ({
				name: entry.name,
				percentLabel: formatPercent(entry.seconds, total),
			})),
		});
	}
	return bars;
}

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
 * Collects every project name of an unfiltered snapshot as filter suggestions, skipping values
 * that cannot be used as a filter and duplicates.
 */
function collectProjectOptions(snapshot: StatsSnapshot): readonly string[] {
	const seen = new Set<string>();
	for (const entry of snapshot.projects) {
		const name = normalizeProjectFilter(entry.name);
		if (typeof name === 'string') {
			seen.add(name);
		}
	}
	return [...seen];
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
