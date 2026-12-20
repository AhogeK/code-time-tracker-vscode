import { formatCompactDuration } from '../common/duration';
import type { DailyPoint, HourlyPoint, WeekHourPoint } from '../stats/models';
import { escapeHtml } from '../ui/statistics-html';
import { WEEKDAY_LABELS } from './render-model';

/**
 * Resolved theme tokens handed to the canvas charts. ECharts paints into a canvas, so it cannot
 * read CSS custom properties: the webview resolves the `--ctt-*` tokens once per render and passes
 * concrete colours here.
 */
export interface ChartTheme {
	readonly accent: string;
	readonly foreground: string;
	readonly muted: string;
	readonly surface: string;
	readonly well: string;
	readonly border: string;
	readonly isDark: boolean;
}

export interface HeatScale {
	/** Colour for a zero/quiet cell. */
	readonly quiet: string;
	/** Continuous ramp stops: low → mid → peak. */
	readonly low: string;
	readonly mid: string;
	readonly high: string;
}

interface Rgb {
	readonly r: number;
	readonly g: number;
	readonly b: number;
}

/** Parses #rgb, #rrggbb and rgb()/rgba() values; returns null for anything unrecognised. */
export function parseColor(input: string): Rgb | null {
	const value = input.trim();
	const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
	if (hex !== null) {
		const digits = hex[1];
		const full =
			digits.length === 3
				? digits
						.split('')
						.map((digit) => digit + digit)
						.join('')
				: digits;
		return {
			r: Number.parseInt(full.slice(0, 2), 16),
			g: Number.parseInt(full.slice(2, 4), 16),
			b: Number.parseInt(full.slice(4, 6), 16),
		};
	}
	const rgb = /^rgba?\(([^)]+)\)$/i.exec(value);
	if (rgb !== null) {
		const parts = rgb[1].split(/[\s,/]+/).filter((part) => part.length > 0);
		if (parts.length >= 3) {
			const channels = parts.slice(0, 3).map((part) => Number.parseFloat(part));
			if (channels.every((channel) => Number.isFinite(channel))) {
				const clamp = (channel: number) => Math.max(0, Math.min(255, Math.round(channel)));
				return { r: clamp(channels[0]), g: clamp(channels[1]), b: clamp(channels[2]) };
			}
		}
	}
	return null;
}

function toHex({ r, g, b }: Rgb): string {
	const part = (channel: number) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, '0');
	return `#${part(r)}${part(g)}${part(b)}`;
}

/** Linear mix of two colours: ratio 0 returns `from`, 1 returns `to`. Unknown inputs return `from`. */
export function mixColor(from: string, to: string, ratio: number): string {
	const a = parseColor(from);
	const b = parseColor(to);
	if (a === null || b === null) {
		return from;
	}
	const t = Math.max(0, Math.min(1, ratio));
	return toHex({
		r: a.r + (b.r - a.r) * t,
		g: a.g + (b.g - a.g) * t,
		b: a.b + (b.b - a.b) * t,
	});
}

/** Colour with alpha (`rgba(...)`); falls back to the input when it cannot be parsed. */
export function withAlpha(color: string, alpha: number): string {
	const parsed = parseColor(color);
	if (parsed === null) {
		return color;
	}
	const a = Math.max(0, Math.min(1, alpha));
	return `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${a})`;
}

/**
 * Heat ramp derived from the resolved theme tokens: a quiet cell blends the well and foreground,
 * and the data ramp runs from a light accent tint to the full accent. Approximates the CSS
 * swatches (heat-0..heat-4) so the legend under the chart stays visually in sync.
 */
export function buildHeatScale(theme: ChartTheme): HeatScale {
	return {
		quiet: mixColor(theme.well, theme.foreground, 0.08),
		low: mixColor(theme.well, theme.accent, 0.12),
		mid: mixColor(theme.well, theme.accent, 0.55),
		high: theme.accent,
	};
}

/**
 * Continuous colour for a cell value (seconds) against the series peak: zero stays quiet, positive
 * values interpolate low → mid → high. A flat series (max ≤ 0) paints everything quiet.
 */
export function heatColorFor(value: number, max: number, scale: HeatScale): string {
	if (!Number.isFinite(value) || !Number.isFinite(max) || !(value > 0) || !(max > 0)) {
		return scale.quiet;
	}
	// Compress the low end: average-per-cell values cluster far below the peak and a linear
	// mapping would paint nearly every cell the same pale tint.
	const ratio = Math.pow(Math.max(0, Math.min(1, value / max)), 0.45);
	if (ratio <= 0.5) {
		return mixColor(scale.low, scale.mid, ratio * 2);
	}
	return mixColor(scale.mid, scale.high, (ratio - 0.5) * 2);
}

export interface WeekGridGeometry {
	readonly cell: number;
	readonly gap: number;
	readonly pitch: number;
	readonly gridLeft: number;
	readonly gridTop: number;
	readonly totalWidth: number;
	readonly totalHeight: number;
	/** 1 = every hour label, 2 = every second, 4 = every fourth. */
	readonly hourLabelStep: number;
}

const WEEK_HOURS = 24;
const WEEK_ROWS = 7;

/**
 * Square-cell layout for the weekday × hour heatmap derived from the card's inner width.
 * The cell size is computed from the width (never stretched); narrow cards thin the hour labels
 * instead of shrinking the labels into each other.
 */
export function buildWeekHourGeometry(containerWidth: number): WeekGridGeometry {
	const leftPad = 4;
	const dayBand = 30;
	const rightPad = 4;
	const gap = 2;
	const topBand = 16;
	const bottomPad = 4;
	const usable = Math.max(0, containerWidth - leftPad - dayBand - rightPad - (WEEK_HOURS - 1) * gap);
	const cell = Math.max(8, Math.min(26, Math.floor(usable / WEEK_HOURS)));
	const width = leftPad + dayBand + WEEK_HOURS * cell + (WEEK_HOURS - 1) * gap + rightPad;
	return {
		cell,
		gap,
		pitch: cell + gap,
		gridLeft: leftPad + dayBand,
		gridTop: topBand,
		totalWidth: width,
		totalHeight: topBand + WEEK_ROWS * cell + (WEEK_ROWS - 1) * gap + bottomPad,
		hourLabelStep: cell >= 16 ? 1 : cell >= 10 ? 2 : 4,
	};
}

export interface WeekCell {
	readonly dayOfWeek: number;
	readonly hour: number;
	readonly averageSeconds: number;
	readonly tooltip: string;
}

/**
 * Expands the sparse weekday-hour points (the statistics layer only emits active cells) into the
 * full Monday–Sunday × 00–23 grid so quiet cells still render.
 */
export function expandWeekHourCells(points: readonly WeekHourPoint[]): readonly { dayOfWeek: number; hour: number; averageSeconds: number }[] {
	const byKey = new Map<string, number>();
	for (const point of points) {
		byKey.set(`${point.dayOfWeek}:${point.hour}`, point.averageSeconds);
	}
	const cells: { dayOfWeek: number; hour: number; averageSeconds: number }[] = [];
	for (let dayOfWeek = 1; dayOfWeek <= WEEK_ROWS; dayOfWeek += 1) {
		for (let hour = 0; hour < WEEK_HOURS; hour += 1) {
			cells.push({ dayOfWeek, hour, averageSeconds: byKey.get(`${dayOfWeek}:${hour}`) ?? 0 });
		}
	}
	return cells;
}

/** Builds the full 168 week-hour cells with per-cell colours against the series peak. */
export function buildWeekCells(points: readonly WeekHourPoint[], scale: HeatScale): readonly (WeekCell & { readonly color: string })[] {
	const expanded = expandWeekHourCells(points);
	let max = 0;
	for (const point of expanded) {
		if (Number.isFinite(point.averageSeconds) && point.averageSeconds > max) {
			max = point.averageSeconds;
		}
	}
	return expanded.map((point) => ({
		...point,
		color: heatColorFor(point.averageSeconds, max, scale),
		tooltip: weekCellTooltip(point.dayOfWeek, point.hour, point.averageSeconds),
	}));
}

function weekCellTooltip(dayOfWeek: number, hour: number, averageSeconds: number): string {
	const day = WEEKDAY_LABELS[dayOfWeek - 1] ?? '';
	const label = `${escapeHtml(day)} ${String(hour).padStart(2, '0')}:00`;
	const reading = averageSeconds > 0 ? `Average: ${formatCompactDuration(averageSeconds)}` : 'No coding recorded';
	return `<strong>${label}</strong><br/>${escapeHtml(reading)}`;
}

export interface YearCell {
	readonly date: string;
	readonly seconds: number;
	readonly color: string;
	readonly tooltip: string;
}

/** Builds the visible year cells (after the leading blanks) with per-cell colours. */
export function buildYearCells(cells: readonly DailyPoint[], scale: HeatScale): readonly YearCell[] {
	let max = 0;
	for (const cell of cells) {
		if (Number.isFinite(cell.seconds) && cell.seconds > max) {
			max = cell.seconds;
		}
	}
	return cells.map((cell) => ({
		date: cell.date,
		seconds: cell.seconds,
		color: heatColorFor(cell.seconds, max, scale),
		tooltip: yearCellTooltip(cell.date, cell.seconds),
	}));
}

function yearCellTooltip(date: string, seconds: number): string {
	const reading = seconds > 0 ? `Coding time: ${formatCompactDuration(seconds)}` : 'No coding recorded';
	return `<strong>${escapeHtml(date)}</strong><br/>${escapeHtml(reading)}`;
}

export interface YearGridGeometry {
	readonly cell: number;
	readonly gap: number;
	readonly pitch: number;
	readonly gridLeft: number;
	readonly gridTop: number;
	readonly totalWidth: number;
	readonly totalHeight: number;
}

/**
 * Square-cell layout for the yearly heatmap: the week columns fill the card when they can and
 * keep a 8 px floor (the scroll container takes over when the card is narrower than the grid).
 */
export function buildYearGeometry(containerWidth: number, columns: number): YearGridGeometry {
	const weekdayBand = 28;
	const topBand = 18;
	const rightPad = 2;
	const gap = 2;
	const columnCount = Math.max(1, columns);
	const usable = Math.max(0, containerWidth - weekdayBand - rightPad - (columnCount - 1) * gap);
	const cell = Math.max(8, Math.min(20, Math.floor(usable / columnCount)));
	return {
		cell,
		gap,
		pitch: cell + gap,
		gridLeft: weekdayBand,
		gridTop: topBand,
		totalWidth: weekdayBand + columnCount * cell + (columnCount - 1) * gap + rightPad,
		totalHeight: topBand + 7 * cell + 6 * gap + 2,
	};
}

/** Day labels shown beside the yearly grid: all seven in the gutter. */
export function yearWeekdayLabels(): readonly string[] {
	return WEEKDAY_LABELS.map((label) => label.slice(0, 3));
}

export interface BarPoint {
	readonly axisLabel: string;
	readonly seconds: number;
	readonly tooltip: string;
}

/** Builds the daily bar series (date axis labels + tooltip strings) from the recent activity. */
export function buildRecentBarPoints(daily: readonly DailyPoint[]): readonly BarPoint[] {
	return daily.map((point) => ({
		axisLabel: point.date.slice(5),
		seconds: point.seconds,
		tooltip: `<strong>${escapeHtml(point.date)}</strong><br/>Coding time: ${escapeHtml(formatCompactDuration(point.seconds))}`,
	}));
}

/** Builds the hourly bar series (00..23) from the hourly averages. */
export function buildHourlyBarPoints(hours: readonly HourlyPoint[]): readonly BarPoint[] {
	return hours.map((point) => ({
		axisLabel: `${String(point.hour).padStart(2, '0')}:00`,
		seconds: point.averageSeconds,
		tooltip: `<strong>${String(point.hour).padStart(2, '0')}:00–${String((point.hour + 1) % 24).padStart(2, '0')}:00</strong><br/>Average: ${escapeHtml(formatCompactDuration(point.averageSeconds))}`,
	}));
}

