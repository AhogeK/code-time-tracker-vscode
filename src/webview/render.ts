import { formatCompactDuration } from '../common/duration';
import type { DailyPoint, DistributionEntry, HourlyPoint, StatsSnapshot, SummaryStats, WeekHourPoint } from '../stats/models';
import {
	WEEKDAY_LABELS,
	buildDailyBars,
	buildDistributionBars,
	buildHourlyBars,
	buildTimeOfDayBars,
	buildWeekHourGrid,
	buildYearlySummaryText,
} from './render-model';

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface AppHandles {
	readonly status: HTMLElement;
	readonly data: HTMLElement;
	readonly refreshButton: HTMLButtonElement;
	readonly updated: HTMLElement;
}

function element<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className?: string,
	text?: string,
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className !== undefined) {
		node.className = className;
	}
	if (text !== undefined) {
		node.textContent = text;
	}
	return node;
}

function svgElement(tag: string, attributes: Readonly<Record<string, string>>): SVGElement {
	const node = document.createElementNS(SVG_NS, tag);
	for (const [name, value] of Object.entries(attributes)) {
		node.setAttribute(name, value);
	}
	return node;
}

function formatLocalTime(epochMs: number): string {
	return new Date(epochMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatHour(hour: number): string {
	return `${String(hour).padStart(2, '0')}:00`;
}

/** Builds the persistent chrome (live status region, header, data region, footer). */
export function createApp(
	status: HTMLElement,
	content: HTMLElement,
	onRefresh: () => void,
): AppHandles {
	content.replaceChildren();
	const header = element('header', 'app-header');
	const title = element('h1', undefined, 'Code Time Tracker Statistics');
	const updated = element('p', 'meta', 'Last updated: —');
	const refreshButton = element('button', undefined, 'Refresh');
	refreshButton.type = 'button';
	refreshButton.setAttribute('aria-label', 'Refresh statistics');
	refreshButton.addEventListener('click', () => {
		onRefresh();
	});
	header.append(title, updated, refreshButton);

	const data = element('main');
	data.id = 'data';
	const footer = element('footer');
	footer.textContent =
		'Computed locally from the shared database. The ctt-server remains the source of truth.';
	content.append(header, data, footer);
	return { status, data, refreshButton, updated };
}

/** Loading state: header stays mounted; only the data region changes. */
export function renderLoading(app: AppHandles): void {
	app.status.textContent = 'Loading statistics…';
	app.data.setAttribute('aria-busy', 'true');
	const message = element('p', 'subtext', 'Loading statistics…');
	app.data.replaceChildren(message);
}

/** Error state with public failure text and a Retry button. */
export function renderError(
	app: AppHandles,
	code: string,
	message: string,
	onRetry: () => void,
): void {
	app.status.textContent = 'Statistics could not be loaded.';
	app.data.setAttribute('aria-busy', 'false');
	const box = element('section', 'error-state');
	box.setAttribute('role', 'alert');
	const heading = element('h2', undefined, 'Statistics unavailable');
	const detail = element('p', undefined, message);
	const retry = element('button', undefined, 'Retry');
	retry.type = 'button';
	retry.setAttribute('aria-label', 'Retry loading statistics');
	retry.addEventListener('click', () => {
		onRetry();
	});
	box.append(heading, detail, retry);
	if (code !== 'UNKNOWN') {
		const codeLine = element('p', 'subtext', `Error code: ${code}`);
		box.append(codeLine);
	}
	app.data.replaceChildren(box);
}

function appendSummaryCards(container: HTMLElement, summary: SummaryStats): void {
	const grid = element('div', 'summary-grid');
	const cards: readonly (readonly [string, number])[] = [
		['Today', summary.today],
		['Daily Avg', summary.dailyAverage],
		['This Week', summary.thisWeek],
		['This Month', summary.thisMonth],
		['This Year', summary.thisYear],
		['Total', summary.total],
	];
	for (const [label, seconds] of cards) {
		const card = element('div', 'summary-card');
		card.append(
			element('span', 'label', label),
			element('span', 'value', formatCompactDuration(seconds)),
		);
		grid.append(card);
	}
	container.append(grid);
}

function appendDataTable(
	parent: HTMLElement,
	summaryLabel: string,
	headers: readonly [string, string],
	rows: readonly (readonly [string, string])[],
): void {
	const details = element('details');
	details.append(element('summary', undefined, summaryLabel));
	if (rows.length === 0) {
		details.append(element('p', 'subtext', 'No recorded activity.'));
		parent.append(details);
		return;
	}
	const scroll = element('div', 'table-scroll');
	const table = element('table');
	const thead = element('thead');
	const headerRow = element('tr');
	for (const header of headers) {
		const th = element('th', undefined, header);
		th.scope = 'col';
		headerRow.append(th);
	}
	thead.append(headerRow);
	const tbody = element('tbody');
	const fragment = document.createDocumentFragment();
	for (const [first, second] of rows) {
		const row = element('tr');
		const firstCell = element('th', undefined, first);
		firstCell.scope = 'row';
		const secondCell = element('td', undefined, second);
		row.append(firstCell, secondCell);
		fragment.append(row);
	}
	tbody.append(fragment);
	table.append(thead, tbody);
	scroll.append(table);
	details.append(scroll);
	parent.append(details);
}

function chartFigure(caption: string, subtext?: string): { figure: HTMLElement; body: HTMLElement } {
	const figure = element('figure', 'card');
	const figcaption = element('figcaption', undefined, caption);
	const body = element('div');
	figure.append(figcaption);
	if (subtext !== undefined) {
		figure.append(element('p', 'subtext', subtext));
	}
	figure.append(body);
	return { figure, body };
}

function heatLevel(seconds: number, thresholds: readonly [number, number, number]): number {
	if (seconds <= 0) {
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

function appendLegend(parent: HTMLElement): void {
	const legend = element('div', 'legend');
	legend.setAttribute('aria-hidden', 'true');
	legend.append(element('span', undefined, 'Less'));
	for (let level = 0; level <= 4; level += 1) {
		const swatch = element('span', `swatch heat-${level}`);
		legend.append(swatch);
	}
	legend.append(element('span', undefined, 'More'));
	parent.append(legend);
}

function appendYearlySection(container: HTMLElement, snapshot: StatsSnapshot): void {
	const section = element('section', 'card card-wide');
	const heading = element('h2', undefined, 'Yearly Coding Activity');
	const subtext = element(
		'p',
		'subtext',
		buildYearlySummaryText(snapshot.yearlyActivity.activeDays, snapshot.yearlyActivity.streaks),
	);
	section.append(heading, subtext);

	const grid = element('div', 'year-grid');
	grid.setAttribute('role', 'img');
	grid.setAttribute('aria-label', 'Yearly coding activity heatmap; see data table below');
	for (const point of snapshot.yearlyActivity.daily) {
		const level = heatLevel(point.seconds, [900, 3_600, 7_200]);
		const cell = element('span', `heat-cell heat-${level}`);
		cell.setAttribute('aria-hidden', 'true');
		cell.title = `${point.date}: ${formatCompactDuration(point.seconds)}`;
		grid.append(cell);
	}
	section.append(grid);
	appendLegend(section);
	appendDataTable(
		section,
		'Show data table',
		['Date', 'Coding time'],
		snapshot.yearlyActivity.daily.map((point) => [point.date, formatCompactDuration(point.seconds)]),
	);
	container.append(section);
}

function appendBarChart(
	parent: HTMLElement,
	values: readonly { readonly label: string; readonly title: string; readonly heightPercent: number }[],
	ariaLabel: string,
): void {
	const width = 300;
	const height = 100;
	const svg = svgElement('svg', {
		class: 'chart-svg',
		viewBox: `0 0 ${width} ${height}`,
		role: 'img',
		'aria-label': ariaLabel,
		preserveAspectRatio: 'none',
	});
	if (values.length === 0) {
		parent.append(svg);
		return;
	}
	const slot = width / values.length;
	const barWidth = Math.max(slot - 2, 1);
	for (let index = 0; index < values.length; index += 1) {
		const value = values[index];
		const barHeight = (value.heightPercent / 100) * (height - 4);
		const rect = svgElement('rect', {
			class: 'bar',
			x: String(index * slot + 1),
			y: String(height - barHeight),
			width: String(barWidth),
			height: String(Math.max(barHeight, 0)),
		});
		const titleNode = svgElement('title', {});
		titleNode.textContent = value.title;
		rect.append(titleNode);
		svg.append(rect);
	}
	parent.append(svg);
}

function appendRecentSection(container: HTMLElement, snapshot: StatsSnapshot): void {
	const { figure, body } = chartFigure(
		'Coding Activity (Last 30 Days)',
		`Total: ${formatCompactDuration(snapshot.recentActivity.totalSeconds)}`,
	);
	const bars = buildDailyBars(snapshot.recentActivity.daily);
	appendBarChart(
		body,
		bars.map((bar) => ({
			label: bar.date,
			title: `${bar.date}: ${bar.durationLabel}`,
			heightPercent: bar.heightPercent,
		})),
		`Daily coding activity bar chart for the last 30 days; total ${formatCompactDuration(snapshot.recentActivity.totalSeconds)}. See data table.`,
	);
	appendDataTable(
		body,
		'Show data table',
		['Date', 'Coding time'],
		bars.map((bar) => [bar.date, bar.durationLabel]),
	);
	container.append(figure);
}

function weekCellLabel(dayOfWeek: number, hour: number, averageSeconds: number): string {
	return `${WEEKDAY_LABELS[dayOfWeek - 1]} ${formatHour(hour)} - ${formatCompactDuration(averageSeconds)}`;
}

function appendWeekHourSection(container: HTMLElement, points: readonly WeekHourPoint[]): void {
	const { figure, body } = chartFigure(
		'Weekly Coding Activity by Hour',
		'Average per weekday-hour cell over the session date span.',
	);
	const grid = buildWeekHourGrid(points);
	const scroll = element('div', 'heatmap-scroll');
	const week = element('div', 'week-grid');
	week.setAttribute('role', 'group');
	week.setAttribute('aria-label', 'Weekly coding activity by hour heatmap, Monday to Sunday, 00:00 to 23:00; see data table below');
	const headerRow = element('div', 'week-row week-hour-labels');
	headerRow.append(element('span', 'week-label', ''));
	const hourLabels = element('div', 'week-hours');
	for (let hour = 0; hour < 24; hour += 1) {
		hourLabels.append(element('span', 'week-hour', String(hour).padStart(2, '0')));
	}
	headerRow.append(hourLabels);
	week.append(headerRow);
	for (let dayOfWeek = 1; dayOfWeek <= 7; dayOfWeek += 1) {
		const row = element('div', 'week-row');
		const label = element('span', 'week-label', WEEKDAY_LABELS[dayOfWeek - 1].slice(0, 3));
		const cells = element('div', 'week-hours');
		for (let hour = 0; hour < 24; hour += 1) {
			const cell = grid[(dayOfWeek - 1) * 24 + hour];
			const level = heatLevel(cell.averageSeconds, [300, 1_800, 3_600]);
			const hourCell = element('span', `week-hour heat-${level}`);
			hourCell.setAttribute('role', 'img');
			hourCell.setAttribute('aria-label', weekCellLabel(dayOfWeek, hour, cell.averageSeconds));
			hourCell.title = weekCellLabel(dayOfWeek, hour, cell.averageSeconds);
			cells.append(hourCell);
		}
		row.append(label, cells);
		week.append(row);
	}
	scroll.append(week);
	body.append(scroll);
	appendLegend(body);
	const activeCells = grid.filter((cell) => cell.averageSeconds > 0);
	appendDataTable(
		body,
		'Show data table',
		['Weekday and hour', 'Average'],
		activeCells.map((cell) => [
			`${WEEKDAY_LABELS[cell.dayOfWeek - 1]} ${formatHour(cell.hour)}`,
			formatCompactDuration(cell.averageSeconds),
		]),
	);
	container.append(figure);
}

function appendHourlySection(container: HTMLElement, hours: readonly HourlyPoint[], activeDays: number): void {
	const { figure, body } = chartFigure('Average Hourly Coding Duration', `Based on ${activeDays} active days`);
	const bars = buildHourlyBars(hours);
	appendBarChart(
		body,
		bars.map((bar) => ({
			label: formatHour(bar.hour),
			title: `${formatHour(bar.hour)}: ${bar.durationLabel}`,
			heightPercent: bar.heightPercent,
		})),
		`Average hourly coding duration across 24 hours, based on ${activeDays} active days. See data table.`,
	);
	appendDataTable(
		body,
		'Show data table',
		['Hour', 'Average'],
		bars.map((bar) => [formatHour(bar.hour), bar.durationLabel]),
	);
	container.append(figure);
}

function appendBarList(container: HTMLElement, items: readonly { readonly label: string; readonly valueLabel: string; readonly percent: number; readonly className: string }[]): void {
	if (items.length === 0) {
		container.append(element('p', 'subtext', 'No recorded activity.'));
		return;
	}
	const list = element('div', 'bar-list');
	for (const item of items) {
		const row = element('div', 'bar-row');
		const name = element('span', 'bar-name', item.label);
		const value = element('span', 'bar-value', item.valueLabel);
		const track = svgElement('svg', {
			class: `bar-track ${item.className}`,
			viewBox: '0 0 100 6',
			preserveAspectRatio: 'none',
			'aria-hidden': 'true',
		});
		const width = Math.max(0, Math.min(100, item.percent));
		track.append(
			svgElement('rect', { x: '0', y: '0', width: String(width), height: '6' }),
		);
		row.append(name, value, track);
		list.append(row);
	}
	container.append(list);
}

function appendDistributionSection(
	container: HTMLElement,
	caption: string,
	entries: readonly DistributionEntry[],
): void {
	const { figure, body } = chartFigure(caption);
	const bars = buildDistributionBars(entries);
	appendBarList(
		body,
		bars.map((bar) => ({
			label: bar.name.length > 0 ? bar.name : '(blank)',
			valueLabel: `${bar.durationLabel} (${bar.percentLabel})`,
			percent: Number.parseFloat(bar.percentLabel),
			className: 'dist',
		})),
	);
	container.append(figure);
}

function appendTimeOfDaySection(container: HTMLElement, entries: readonly DistributionEntry[]): void {
	const { figure, body } = chartFigure('Time of Day Distribution');
	const bars = buildTimeOfDayBars(entries);
	appendBarList(
		body,
		bars.map((bar) => ({
			label: `${bar.name} (${bar.rangeLabel})`,
			valueLabel: `${bar.durationLabel} (${bar.percentLabel})`,
			percent: Number.parseFloat(bar.percentLabel),
			className: `time-${bar.name.toLowerCase()}`,
		})),
	);
	container.append(figure);
}

function takeFirst(host: HTMLElement): HTMLElement {
	const first = host.firstElementChild;
	if (first === null) {
		return host;
	}
	host.removeChild(first);
	return first instanceof HTMLElement ? first : host;
}

/** Renders a snapshot into the data region, keeping the persistent header intact. */
export function renderSnapshot(app: AppHandles, snapshot: StatsSnapshot, generatedAtMs: number): void {
	app.updated.textContent = `Last updated: ${formatLocalTime(generatedAtMs)}`;
	app.status.textContent = 'Statistics updated.';
	app.data.setAttribute('aria-busy', 'false');

	const summarySection = element('section', 'card');
	summarySection.append(element('h2', undefined, 'Summary'));
	appendSummaryCards(summarySection, snapshot.summary);

	if (snapshot.summary.total === 0) {
		const empty = element('section', 'empty-state');
		empty.append(
			element('h2', undefined, 'No coding activity recorded yet'),
			element(
				'p',
				undefined,
				'Edit files in VS Code to start tracking. Statistics appear here after the first tracked session.',
			),
		);
		app.data.replaceChildren(summarySection, empty);
		return;
	}

	const yearlyHost = element('div');
	appendYearlySection(yearlyHost, snapshot);
	const yearlySection = takeFirst(yearlyHost);
	const grid = element('div', 'view-grid');
	const addToGrid = (build: (host: HTMLElement) => void): void => {
		const host = element('div');
		build(host);
		grid.append(takeFirst(host));
	};
	addToGrid((host) => appendRecentSection(host, snapshot));
	addToGrid((host) => appendWeekHourSection(host, snapshot.weekHour.points));
	addToGrid((host) => appendHourlySection(host, snapshot.hourly.hours, snapshot.hourly.activeDays));
	addToGrid((host) => appendDistributionSection(host, 'Language Distribution', snapshot.languages));
	addToGrid((host) => appendDistributionSection(host, 'Project Distribution', snapshot.projects));
	addToGrid((host) => appendTimeOfDaySection(host, snapshot.timeOfDay));
	app.data.replaceChildren(summarySection, yearlySection, grid);
}
