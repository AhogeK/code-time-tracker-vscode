/** Raw session projection used by the pure statistics module. */
export interface StatsRow {
	readonly sessionUuid?: string;
	readonly startTime: string;
	readonly endTime: string;
	readonly projectName: string;
	readonly language: string;
}

/** One validated session in local wall-clock milliseconds. */
export interface SessionFact {
	readonly startMs: number;
	readonly endMs: number;
	readonly projectName: string;
	readonly language: string;
	readonly sessionUuid: string;
}

export interface SummaryStats {
	readonly today: number;
	readonly dailyAverage: number;
	readonly thisWeek: number;
	readonly thisMonth: number;
	readonly thisYear: number;
	readonly total: number;
}

export interface DailyPoint {
	/** Local calendar date `YYYY-MM-DD`. */
	readonly date: string;
	readonly seconds: number;
}

export interface StreakStats {
	readonly current: number;
	readonly max: number;
}

export interface YearlyActivityStats {
	readonly daily: readonly DailyPoint[];
	readonly activeDays: number;
	readonly streaks: StreakStats;
}

export interface RecentActivityStats {
	readonly daily: readonly DailyPoint[];
	readonly totalSeconds: number;
}

export interface WeekHourPoint {
	/** ISO weekday: 1 = Monday … 7 = Sunday. */
	readonly dayOfWeek: number;
	readonly hour: number;
	readonly averageSeconds: number;
}

export interface WeekdayCount {
	readonly dayOfWeek: number;
	readonly days: number;
}

export interface WeekHourStats {
	readonly points: readonly WeekHourPoint[];
	readonly weekdayCounts: readonly WeekdayCount[];
}

export interface HourlyPoint {
	readonly hour: number;
	readonly averageSeconds: number;
}

export interface HourlyStats {
	readonly hours: readonly HourlyPoint[];
	readonly activeDays: number;
}

export interface DistributionEntry {
	readonly name: string;
	readonly seconds: number;
}

export interface StatsSnapshot {
	readonly summary: SummaryStats;
	readonly yearlyActivity: YearlyActivityStats;
	readonly recentActivity: RecentActivityStats;
	readonly weekHour: WeekHourStats;
	readonly hourly: HourlyStats;
	readonly languages: readonly DistributionEntry[];
	readonly projects: readonly DistributionEntry[];
	readonly timeOfDay: readonly DistributionEntry[];
}
