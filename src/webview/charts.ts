import { graphic, init, use, type EChartsType } from 'echarts/core';
import type { EChartsOption } from 'echarts';
import { BarChart, CustomChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { StatsSnapshot } from '../stats/models';
import {
	buildHeatScale,
	buildHourlyBarPoints,
	buildRecentBarPoints,
	buildWeekCells,
	buildWeekHourGeometry,
	buildYearCells,
	buildYearGeometry,
	hourCategoryLabels,
	mixColor,
	withAlpha,
	yearWeekdayLabels,
	type BarPoint,
	type ChartTheme,
	type HeatScale,
} from './chart-model';
import { WEEKDAY_LABELS, buildYearCalendar } from './render-model';

// Only the chart types the panel draws are registered so the webview bundle stays small.
use([CanvasRenderer, BarChart, CustomChart, GridComponent, TooltipComponent]);

const CHART_HEIGHT = 176;
const AXIS_FONT_SIZE = 10;

/** Resolves the concrete `--vscode-*` colours once per render; canvas charts cannot read CSS vars. */
export function readChartTheme(): ChartTheme {
	const style = getComputedStyle(document.documentElement);
	const token = (name: string, fallback: string): string => {
		const value = style.getPropertyValue(name).trim();
		return value.length > 0 ? value : fallback;
	};
	const isDark =
		document.body.classList.contains('vscode-dark') ||
		document.body.classList.contains('vscode-high-contrast');
	return {
		accent: token('--vscode-charts-blue', isDark ? '#3794ff' : '#007acc'),
		foreground: token('--vscode-foreground', isDark ? '#cccccc' : '#3b3b3b'),
		muted: token('--vscode-descriptionForeground', isDark ? '#9d9d9d' : '#717171'),
		surface: token('--vscode-editorWidget-background', isDark ? '#202020' : '#f3f3f3'),
		well: token('--vscode-editor-background', isDark ? '#1f1f1f' : '#ffffff'),
		border: token('--vscode-widget-border', isDark ? '#404040' : '#e5e5e5'),
		isDark,
	};
}

function fontFamily(): string {
	return getComputedStyle(document.body).fontFamily || 'sans-serif';
}

function tooltipStyle(theme: ChartTheme): Record<string, unknown> {
	return {
		backgroundColor: theme.isDark
			? mixColor(theme.surface, '#000000', 0.35)
			: mixColor(theme.surface, '#ffffff', 0.75),
		borderColor: theme.border,
		borderWidth: 1,
		padding: [8, 12],
		extraCssText: 'border-radius: 8px; box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28);',
		textStyle: { color: theme.foreground, fontSize: 12, fontFamily: fontFamily() },
		confine: true,
		transitionDuration: 0.12,
	};
}

interface Mounted {
	dispose(): void;
}

let mounted: Mounted[] = [];

/** Disposes every chart instance and observer created by the previous render. */
export function disposeCharts(): void {
	for (const entry of mounted) {
		entry.dispose();
	}
	mounted = [];
}

function prefersReducedMotion(): boolean {
	return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

type Paint = (chart: EChartsType, width: number, first: boolean) => void;

function contentWidth(target: HTMLElement): number {
	const style = getComputedStyle(target);
	const padding = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
	return Math.max(0, Math.floor(target.clientWidth - padding));
}

function mountChart(host: HTMLElement, paint: Paint): void {
	const chart = init(host, undefined, { renderer: 'canvas' });
	const target = host.parentElement ?? host;
	let lastWidth = -1;
	let first = true;
	const run = (width: number): void => {
		const effective = Math.max(1, Math.floor(width));
		paint(chart, effective, first);
		first = false;
		chart.resize();
		lastWidth = contentWidth(target);
	};
	const observer = new ResizeObserver(() => {
		const width = contentWidth(target);
		if (width !== lastWidth) {
			run(width);
		}
	});
	mounted.push({
		dispose: () => {
			observer.disconnect();
			chart.dispose();
		},
	});
	observer.observe(target);
	run(Math.max(1, contentWidth(target) || host.clientWidth || 640));
}

function textItem(
	text: string,
	x: number,
	y: number,
	align: 'left' | 'center' | 'right',
	color: string,
): Record<string, unknown> {
	return {
		type: 'text',
		style: {
			text,
			x,
			y,
			fill: color,
			font: `500 ${AXIS_FONT_SIZE}px ${fontFamily()}`,
			align,
			verticalAlign: 'middle',
		},
	};
}

function renderWeekHourChart(host: HTMLElement, snapshot: StatsSnapshot, theme: ChartTheme, scale: HeatScale): void {
	const cells = buildWeekCells(snapshot.weekHour.points, scale);
	const reduced = prefersReducedMotion();
	const dayLabels = WEEKDAY_LABELS.map((label) => label.slice(0, 3));

	mountChart(host, (chart, width, first) => {
		const geometry = buildWeekHourGeometry(width);
		host.style.height = `${geometry.totalHeight}px`;
		host.style.width = geometry.totalWidth > width ? `${geometry.totalWidth}px` : '';
		chart.resize();
		const pitch = geometry.pitch;
		const gridLeft = geometry.gridLeft;
		const gridTop = geometry.gridTop;
		const option = {
			backgroundColor: 'transparent',
			animation: !reduced && first,
			textStyle: { fontFamily: fontFamily() },
			tooltip: {
				...tooltipStyle(theme),
				formatter: (params: unknown): string => {
					const dataIndex = (params as { dataIndex?: number }).dataIndex ?? -1;
					return cells[dataIndex]?.tooltip ?? '';
				},
			},
			series: [
				{
					type: 'custom',
					coordinateSystem: 'none',
					data: cells.map((cell, index) => ({ value: [cell.dayOfWeek, cell.hour, index] })),
					renderItem: (params: { dataIndex: number }) => {
						const cell = cells[params.dataIndex];
						if (cell === undefined) {
							return null;
						}
						return {
							type: 'rect',
							shape: {
								x: gridLeft + cell.hour * pitch,
								y: gridTop + (cell.dayOfWeek - 1) * pitch,
								width: geometry.cell,
								height: geometry.cell,
								r: Math.max(2, Math.round(geometry.cell * 0.18)),
							},
							style: { fill: cell.color },
							enterFrom: { style: { opacity: 0 } },
							emphasis: {
								style: { shadowBlur: 10, shadowColor: 'rgba(0, 0, 0, 0.45)', shadowOffsetY: 2 },
							},
						};
					},
				},
				{
					type: 'custom',
					coordinateSystem: 'none',
					silent: true,
					data: dayLabels.map((_, row) => ({ value: [row] })),
					renderItem: (params: { dataIndex: number }) =>
						textItem(
							dayLabels[params.dataIndex] ?? '',
							gridLeft - 6,
							gridTop + params.dataIndex * pitch + geometry.cell / 2,
							'right',
							theme.muted,
						),
				},
				{
					type: 'custom',
					coordinateSystem: 'none',
					silent: true,
					data: Array.from({ length: 24 }, (_, hour) => ({ value: [hour] })),
					renderItem: (params: { dataIndex: number }) => {
						const hour = params.dataIndex;
						if (hour % geometry.hourLabelStep !== 0) {
							return null;
						}
						return textItem(
							String(hour).padStart(2, '0'),
							gridLeft + hour * pitch + geometry.cell / 2,
							8,
							'center',
							theme.muted,
						);
					},
				},
			],
		};
		chart.setOption(option as unknown as EChartsOption, true);
	});
}

function renderYearChart(host: HTMLElement, snapshot: StatsSnapshot, theme: ChartTheme, scale: HeatScale): void {
	const calendar = buildYearCalendar(snapshot.yearlyActivity.daily);
	const cells = buildYearCells(calendar.cells, scale);
	const reduced = prefersReducedMotion();
	const weekdayLabels = yearWeekdayLabels();
	const ticks = calendar.monthTicks;

	mountChart(host, (chart, width, first) => {
		const geometry = buildYearGeometry(width, calendar.columns);
		host.style.height = `${geometry.totalHeight}px`;
		host.style.width = geometry.totalWidth > width ? `${geometry.totalWidth}px` : '';
		chart.resize();
		const pitch = geometry.pitch;
		const gridLeft = geometry.gridLeft;
		const gridTop = geometry.gridTop;
		const columnOf = (index: number): number => Math.floor((calendar.leadingBlanks + index) / 7);
		const rowOf = (index: number): number => (calendar.leadingBlanks + index) % 7;
		const option = {
			backgroundColor: 'transparent',
			animation: !reduced && first,
			textStyle: { fontFamily: fontFamily() },
			tooltip: {
				...tooltipStyle(theme),
				formatter: (params: unknown): string => {
					const dataIndex = (params as { dataIndex?: number }).dataIndex ?? -1;
					return cells[dataIndex]?.tooltip ?? '';
				},
			},
			series: [
				{
					type: 'custom',
					coordinateSystem: 'none',
					data: cells.map((_, index) => ({ value: [columnOf(index), rowOf(index), index] })),
					renderItem: (params: { dataIndex: number }) => {
						const cell = cells[params.dataIndex];
						if (cell === undefined) {
							return null;
						}
						const column = columnOf(params.dataIndex);
						const row = rowOf(params.dataIndex);
						return {
							type: 'rect',
							shape: {
								x: gridLeft + column * pitch,
								y: gridTop + row * pitch,
								width: geometry.cell,
								height: geometry.cell,
								r: Math.max(2, Math.round(geometry.cell * 0.18)),
							},
							style: { fill: cell.color },
							enterFrom: { style: { opacity: 0 } },
							emphasis: {
								style: { shadowBlur: 8, shadowColor: 'rgba(0, 0, 0, 0.45)', shadowOffsetY: 1 },
							},
						};
					},
				},
				{
					type: 'custom',
					coordinateSystem: 'none',
					silent: true,
					data: weekdayLabels.map((_, row) => ({ value: [row] })),
					renderItem: (params: { dataIndex: number }) =>
						textItem(
							weekdayLabels[params.dataIndex] ?? '',
							gridLeft - 6,
							gridTop + params.dataIndex * pitch + geometry.cell / 2,
							'right',
							theme.muted,
						),
				},
				{
					type: 'custom',
					coordinateSystem: 'none',
					silent: true,
					data: ticks.map((_, index) => ({ value: [index] })),
					renderItem: (params: { dataIndex: number }) => {
						const tick = ticks[params.dataIndex];
						if (tick === undefined) {
							return null;
						}
						const x = gridLeft + tick.column * pitch;
						const previous = ticks[params.dataIndex - 1];
						if (previous !== undefined && (tick.column - previous.column) * pitch < 30) {
							return null;
						}
						return textItem(tick.label, x, 8, 'left', theme.muted);
					},
				},
			],
		};
		chart.setOption(option as unknown as EChartsOption, true);
	});
}

function barOption(
	points: readonly BarPoint[],
	theme: ChartTheme,
	reduced: boolean,
	animate: boolean,
	compactLabels: boolean,
): EChartsOption {
	const accent = theme.accent;
	const top = graphic.LinearGradient
		? new graphic.LinearGradient(0, 0, 0, 1, [
				{ offset: 0, color: withAlpha(accent, 0.72) },
				{ offset: 1, color: accent },
			])
		: accent;
	return {
		backgroundColor: 'transparent',
		animation: !reduced && animate,
		animationDuration: 550,
		animationEasing: 'cubicOut',
		animationDelay: (index: number) => Math.min(index * 14, 280),
		textStyle: { fontFamily: fontFamily() },
		grid: { left: 2, right: 2, top: 10, bottom: 18, containLabel: false },
		tooltip: {
			...tooltipStyle(theme),
			trigger: 'axis',
			axisPointer: { type: 'shadow', shadowStyle: { color: withAlpha(theme.foreground, 0.06) } },
			formatter: (params: unknown): string => {
				const list = params as readonly { dataIndex?: number }[];
				const dataIndex = list[0]?.dataIndex ?? -1;
				return points[dataIndex]?.tooltip ?? '';
			},
		},
		xAxis: {
			type: 'category',
			data: points.map((point) => (compactLabels ? point.axisLabel.slice(0, 2) : point.axisLabel)),
			axisTick: { show: false },
			axisLine: { lineStyle: { color: theme.border } },
			axisLabel: {
				color: theme.muted,
				fontSize: AXIS_FONT_SIZE,
				margin: 8,
				hideOverlap: true,
			},
		},
		yAxis: {
			type: 'value',
			show: false,
			min: 0,
		},
		series: [
			{
				type: 'bar',
				data: points.map((point) => point.seconds),
				barCategoryGap: '32%',
				itemStyle: { color: top, borderRadius: [4, 4, 0, 0] },
				emphasis: { itemStyle: { color: withAlpha(accent, 0.92) } },
			},
		],
	};
}

function renderBarChart(
	host: HTMLElement,
	points: readonly BarPoint[],
	theme: ChartTheme,
	compactLabels: boolean,
): void {
	const reduced = prefersReducedMotion();
	host.style.height = `${CHART_HEIGHT}px`;
	mountChart(host, (chart, _width, first) => {
		chart.setOption(barOption(points, theme, reduced, first, compactLabels) as unknown as EChartsOption, true);
	});
}

/** Mounts the four animated chart canvases of the statistics panel into their host elements. */
export function renderCharts(root: ParentNode, snapshot: StatsSnapshot): void {
	disposeCharts();
	const theme = readChartTheme();
	const scale = buildHeatScale(theme);
	const findHost = (name: string): HTMLElement | null =>
		root.querySelector<HTMLElement>(`[data-chart="${name}"]`);

	const yearHost = findHost('yearly');
	if (yearHost !== null) {
		renderYearChart(yearHost, snapshot, theme, scale);
	}
	const weekHost = findHost('week-hour');
	if (weekHost !== null) {
		renderWeekHourChart(weekHost, snapshot, theme, scale);
	}
	const recentHost = findHost('recent');
	if (recentHost !== null) {
		renderBarChart(recentHost, buildRecentBarPoints(snapshot.recentActivity.daily), theme, false);
	}
	const hourlyHost = findHost('hourly');
	if (hourlyHost !== null) {
		renderBarChart(hourlyHost, buildHourlyBarPoints(snapshot.hourly.hours), theme, true);
	}
}

/** Hour labels for the hourly bar chart axis; exported for callers that need the same labels. */
export { hourCategoryLabels };
