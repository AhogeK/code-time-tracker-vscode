import { formatCompactDuration } from '../common/duration';
import { MAX_PROJECT_NAME_LENGTH } from '../common/project-name';
import type { DailyPoint, DistributionEntry, HourlyPoint, StatsSnapshot, SummaryStats, WeekHourPoint } from '../stats/models';
import {
	WEEKDAY_LABELS,
	buildDailyAxisLabels,
	buildDailyBars,
	buildDistributionBars,
	buildEmptyStateCopy,
	buildHeatThresholds,
	buildHourlyAxisLabels,
	buildHourlyBars,
	buildProjectFilterState,
	buildTimeOfDayBars,
	buildWeekHourGrid,
	buildYearCalendar,
	buildYearlySummaryText,
	heatLevel,
} from './render-model';
import { normalizeProjectFilter } from './protocol';

const SVG_NS = 'http://www.w3.org/2000/svg';
const FILTER_INPUT_ID = 'ctt-project-filter';
const FILTER_OPTIONS_ID = 'ctt-project-options';

export interface AppHandles {
	readonly status: HTMLElement;
	readonly data: HTMLElement;
	readonly refreshButton: HTMLButtonElement;
	readonly updated: HTMLElement;
	readonly filter: ProjectFilterBar;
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

/**
 * Persistent project filter control: a labelled input backed by the known project names, Apply and
 * Clear actions, the validation message, and the chip that shows the filter the rendered data
 * belongs to. The input only follows a confirmed filter, so unapplied typing survives a refresh.
 */
export class ProjectFilterBar {
	readonly bar: HTMLElement;
	private readonly input: HTMLInputElement;
	private readonly options: HTMLDataListElement;
	private readonly message: HTMLElement;
	private readonly chip: HTMLElement;
	private knownOptions: readonly string[] = [];
	private confirmedProject: string | null = null;

	constructor(private readonly onFilter: (projectName: string | null) => void) {
		const section = element('div', 'filter-section');
		const bar = element('section', 'filter-bar');
		bar.setAttribute('aria-label', 'Project filter');
		const label = element('label', 'filter-label', 'Project');
		label.htmlFor = FILTER_INPUT_ID;
		const input = element('input', 'filter-input');
		input.id = FILTER_INPUT_ID;
		input.type = 'text';
		input.autocomplete = 'off';
		input.maxLength = MAX_PROJECT_NAME_LENGTH;
		input.placeholder = 'All projects';
		input.setAttribute('list', FILTER_OPTIONS_ID);
		const options = element('datalist');
		options.id = FILTER_OPTIONS_ID;
		const applyButton = element('button', 'filter-apply', 'Apply');
		applyButton.type = 'button';
		applyButton.addEventListener('click', () => {
			this.applyRequestedFilter();
		});
		const clearButton = element('button', 'filter-clear', 'Clear');
		clearButton.type = 'button';
		clearButton.addEventListener('click', () => {
			this.requestFilter(null);
		});
		input.addEventListener('keydown', (event) => {
			if (event.key === 'Enter') {
				event.preventDefault();
				this.applyRequestedFilter();
			}
		});
		const actions = element('div', 'filter-actions');
		actions.append(applyButton, clearButton);
		const chip = element('span', 'filter-chip');
		chip.setAttribute('aria-live', 'polite');
		bar.append(label, input, options, actions, chip);
		const message = element('p', 'filter-message');
		message.setAttribute('aria-live', 'polite');
		section.append(bar, message);
		this.bar = section;
		this.input = input;
		this.options = options;
		this.message = message;
		this.chip = chip;
	}

	/** Renders the filter state carried by an incoming snapshot message. */
	applyState(projectName: string | null, snapshot: StatsSnapshot): void {
		const state = buildProjectFilterState(projectName, snapshot, this.knownOptions);
		this.knownOptions = state.options;
		this.chip.textContent = state.chipText ?? '';
		if (projectName !== this.confirmedProject) {
			this.confirmedProject = projectName;
			this.input.value = projectName ?? '';
			this.message.textContent = '';
		}
		this.options.replaceChildren(
			...state.options.map((name) => {
				const option = element('option');
				option.value = name;
				return option;
			}),
		);
	}

	private applyRequestedFilter(): void {
		const requested = this.requestedFilter();
		if (requested === undefined) {
			this.message.textContent = `Project names must be 1–${MAX_PROJECT_NAME_LENGTH} characters without control characters.`;
			return;
		}
		this.requestFilter(requested);
	}

	/** Returns the filter to request: `null` clears, a string applies, `undefined` is invalid input. */
	private requestedFilter(): string | null | undefined {
		const raw = this.input.value;
		return raw.trim().length === 0 ? null : normalizeProjectFilter(raw);
	}

	private requestFilter(projectName: string | null): void {
		this.message.textContent = '';
		this.input.value = projectName ?? '';
		this.onFilter(projectName);
	}
}

/** Builds the persistent chrome (live status region, header, filter bar, data region, footer). */
export function createApp(
	status: HTMLElement,
	content: HTMLElement,
	onRefresh: () => void,
	onFilter: (projectName: string | null) => void,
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

	const filter = new ProjectFilterBar(onFilter);
	const data = element('main');
	data.id = 'data';
	const footer = element('footer');
	footer.textContent =
		'Computed locally from the shared database. The ctt-server remains the source of truth.';
	content.append(header, filter.bar, data, footer);
	return { status, data, refreshButton, updated, filter };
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
	const section = element('section', 'card');
	const heading = element('h2', undefined, 'Yearly Coding Activity');
	const subtext = element(
		'p',
		'subtext',
		buildYearlySummaryText(snapshot.yearlyActivity.activeDays, snapshot.yearlyActivity.streaks),
	);
	section.append(heading, subtext);

	const calendar = buildYearCalendar(snapshot.yearlyActivity.daily);
	const scroll = element('div', 'heatmap-scroll');
	const layout = element('div', 'year-layout');
	const weekdays = element('div', 'year-weekdays');
	weekdays.setAttribute('aria-hidden', 'true');
	for (const label of WEEKDAY_LABELS) {
		weekdays.append(element('span', undefined, label.slice(0, 3)));
	}
	const months = element('div', 'year-months');
	months.setAttribute('aria-hidden', 'true');
	months.style.gridTemplateColumns = `repeat(${Math.max(1, calendar.columns)}, var(--year-cell))`;
	for (const tick of calendar.monthTicks) {
		const label = element('span', 'year-month', tick.label);
		label.style.gridColumn = String(tick.column + 1);
		months.append(label);
	}
	const grid = element('div', 'year-grid');
	grid.setAttribute('role', 'img');
	grid.setAttribute('aria-label', 'Yearly coding activity heatmap; see data table below');
	for (let index = 0; index < calendar.leadingBlanks; index += 1) {
		const blank = element('span', 'heat-cell heat-empty');
		blank.setAttribute('aria-hidden', 'true');
		grid.append(blank);
	}
	const yearThresholds = buildHeatThresholds(calendar.cells.map((point) => point.seconds));
	for (const point of calendar.cells) {
		const level = heatLevel(point.seconds, yearThresholds);
		const cell = element('span', `heat-cell heat-${level}`);
		cell.setAttribute('aria-hidden', 'true');
		cell.title = `${point.date}: ${formatCompactDuration(point.seconds)}`;
		grid.append(cell);
	}
	const calendarBody = element('div', 'year-calendar');
	calendarBody.append(months, grid);
	layout.append(weekdays, calendarBody);
	scroll.append(layout);
	section.append(scroll);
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
	if (values.length === 0) {
		parent.append(element('p', 'subtext', 'No recorded activity.'));
		return;
	}
	const chart = element('div', 'bar-chart');
	chart.setAttribute('role', 'img');
	chart.setAttribute('aria-label', ariaLabel);
	const plot = element('div', 'bar-plot');
	const axis = element('div', 'bar-axis');
	axis.setAttribute('aria-hidden', 'true');
	for (const value of values) {
		const column = element('div', 'bar-column');
		column.title = value.title;
		const bar = element('div', 'bar');
		const heightPercent = Math.max(0, Math.min(100, value.heightPercent));
		bar.style.height = `${heightPercent}%`;
		column.append(bar);
		plot.append(column);
		axis.append(element('span', 'bar-tick', value.label));
	}
	chart.append(plot, axis);
	parent.append(chart);
}

function appendRecentSection(container: HTMLElement, snapshot: StatsSnapshot): void {
	const { figure, body } = chartFigure(
		'Coding Activity (Last 30 Days)',
		`Total: ${formatCompactDuration(snapshot.recentActivity.totalSeconds)}`,
	);
	const bars = buildDailyBars(snapshot.recentActivity.daily);
	const axisLabels = buildDailyAxisLabels(bars);
	appendBarChart(
		body,
		bars.map((bar, index) => ({
			label: axisLabels[index] ?? '',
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
	headerRow.setAttribute('aria-hidden', 'true');
	headerRow.append(element('span', 'week-label', ''));
	const hourLabels = element('div', 'week-hours');
	for (let hour = 0; hour < 24; hour += 1) {
		hourLabels.append(element('span', 'week-hour', String(hour).padStart(2, '0')));
	}
	headerRow.append(hourLabels);
	week.append(headerRow);
	const weekThresholds = buildHeatThresholds(grid.map((cell) => cell.averageSeconds));
	for (let dayOfWeek = 1; dayOfWeek <= 7; dayOfWeek += 1) {
		const row = element('div', 'week-row');
		const label = element('span', 'week-label', WEEKDAY_LABELS[dayOfWeek - 1].slice(0, 3));
		const cells = element('div', 'week-hours');
		for (let hour = 0; hour < 24; hour += 1) {
			const cell = grid[(dayOfWeek - 1) * 24 + hour];
			const level = heatLevel(cell.averageSeconds, weekThresholds);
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
	const axisLabels = buildHourlyAxisLabels();
	appendBarChart(
		body,
		bars.map((bar) => ({
			label: axisLabels[bar.hour] ?? '',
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

/** Renders a snapshot into the data region, keeping the persistent header and filter bar intact. */
export function renderSnapshot(
	app: AppHandles,
	snapshot: StatsSnapshot,
	generatedAtMs: number,
	projectName: string | null,
): void {
	app.updated.textContent = `Last updated: ${formatLocalTime(generatedAtMs)}`;
	app.status.textContent = 'Statistics updated.';
	app.data.setAttribute('aria-busy', 'false');
	app.filter.applyState(projectName, snapshot);

	const summarySection = element('section', 'card');
	summarySection.append(element('h2', undefined, 'Summary'));
	appendSummaryCards(summarySection, snapshot.summary);

	if (snapshot.summary.total === 0) {
		const copy = buildEmptyStateCopy(projectName);
		const empty = element('section', 'empty-state');
		empty.append(element('h2', undefined, copy.heading), element('p', undefined, copy.detail));
		app.data.replaceChildren(summarySection, empty);
		return;
	}

	const extractSection = (build: (host: HTMLElement) => void): HTMLElement => {
		const host = element('div');
		build(host);
		return takeFirst(host);
	};
	const layout = element('div', 'stats-layout');
	const yearlySection = extractSection((host) => appendYearlySection(host, snapshot));
	const recentSection = extractSection((host) => appendRecentSection(host, snapshot));
	// Both hour views share one two-column row so the weekday-hour grid keeps compact cells that
	// match the yearly heatmap instead of stretching to the full card width.
	const hourGrid = element('div', 'charts-grid');
	hourGrid.append(
		extractSection((host) => appendWeekHourSection(host, snapshot.weekHour.points)),
		extractSection((host) => appendHourlySection(host, snapshot.hourly.hours, snapshot.hourly.activeDays)),
	);
	const distributionGrid = element('div', 'distributions-grid');
	distributionGrid.append(
		extractSection((host) => appendDistributionSection(host, 'Language Distribution', snapshot.languages)),
		extractSection((host) => appendDistributionSection(host, 'Project Distribution', snapshot.projects)),
		extractSection((host) => appendTimeOfDaySection(host, snapshot.timeOfDay)),
	);
	layout.append(summarySection, yearlySection, recentSection, hourGrid, distributionGrid);
	app.data.replaceChildren(layout);
}
