import { formatCompactDuration } from '../common/duration';
import { MAX_PROJECT_NAME_LENGTH } from '../common/project-name';
import type { DistributionEntry, HourlyPoint, StatsSnapshot, SummaryStats, WeekHourPoint } from '../stats/models';
import { disposeCharts, renderCharts } from './charts';
import {
	WEEKDAY_LABELS,
	buildDistributionBars,
	buildEmptyStateCopy,
	buildProjectFilterState,
	buildTimeOfDayBars,
	buildYearlySummaryText,
	type FoldedEntry,
} from './render-model';
import { expandWeekHourCells } from './chart-model';
import { normalizeProjectFilter } from './protocol';

const FILTER_INPUT_ID = 'ctt-project-filter';
const FILTER_OPTIONS_ID = 'ctt-project-options';
const FOLDED_TOOLTIP_LIMIT = 8;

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

let distributionCleanups: (() => void)[] = [];

function disposeDistributionScrolling(): void {
	for (const cleanup of distributionCleanups) {
		cleanup();
	}
	distributionCleanups = [];
}

/** Tracks internal list overflow so edge fades and the "Scroll for more" hint stay in sync. */
function setupDistributionScrolling(root: ParentNode): void {
	for (const list of root.querySelectorAll<HTMLElement>('.distributions-grid .bar-list')) {
		const footer = list.closest('figure')?.querySelector<HTMLElement>('.distribution-scroll-hint') ?? null;
		const update = (): void => {
			const scrollable = list.scrollHeight > list.clientHeight + 1;
			const atTop = list.scrollTop <= 1;
			const atBottom = !scrollable || list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
			list.classList.toggle('is-scrollable', scrollable);
			list.classList.toggle('at-top', atTop);
			list.classList.toggle('at-bottom', atBottom);
			if (footer !== null) {
				footer.hidden = !scrollable || atBottom;
			}
		};
		list.addEventListener('scroll', update, { passive: true });
		const observer = new ResizeObserver(update);
		observer.observe(list);
		update();
		distributionCleanups.push(() => {
			list.removeEventListener('scroll', update);
			observer.disconnect();
		});
	}
}

function foldedTooltip(folded: readonly FoldedEntry[]): string {
	const shown = folded
		.slice(0, FOLDED_TOOLTIP_LIMIT)
		.map((entry) => `${entry.name} ${entry.percentLabel}`)
		.join(', ');
	const rest = folded.length - FOLDED_TOOLTIP_LIMIT;
	return `${folded.length} entries folded into Others: ${shown}${rest > 0 ? `, +${rest} more` : ''}`;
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
	disposeCharts();
	disposeDistributionScrolling();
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
	disposeCharts();
	disposeDistributionScrolling();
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

/**
 * Visually hidden data table: the charts are canvases (opaque to assistive tech), so every chart
 * keeps a complete text alternative in the accessibility tree without a visible dropdown.
 */
function appendVisuallyHiddenTable(
	parent: HTMLElement,
	caption: string,
	headers: readonly [string, string],
	rows: readonly (readonly [string, string])[],
): void {
	// The 1px clipping box must be a wrapper: a table ignores height/overflow on itself, so the
	// full row stack would still extend the document's scrollable height.
	const wrapper = element('div', 'visually-hidden');
	const table = element('table');
	table.append(element('caption', undefined, caption));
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
	wrapper.append(table);
	parent.append(wrapper);
}

/**
 * Screen-reader alternative for the weekday × hour heatmap: one `role="img"` label per cell,
 * including quiet cells the canvas paints but the DOM no longer contains.
 */
function appendWeekHourAccessibilityLayer(
	parent: HTMLElement,
	points: readonly WeekHourPoint[],
): void {
	const group = element('div', 'visually-hidden');
	group.setAttribute('role', 'group');
	group.setAttribute('aria-label', 'Weekly coding activity by hour heatmap, Monday to Sunday, 00:00 to 23:00');
	const fragment = document.createDocumentFragment();
	for (const cell of expandWeekHourCells(points)) {
		const label = element(
			'span',
			undefined,
			`${WEEKDAY_LABELS[cell.dayOfWeek - 1]} ${formatHour(cell.hour)} - ${formatCompactDuration(cell.averageSeconds)}`,
		);
		label.setAttribute('role', 'img');
		label.setAttribute('aria-label', label.textContent ?? '');
		fragment.append(label);
	}
	group.append(fragment);
	parent.append(group);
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

	const scroll = element('div', 'heatmap-scroll');
	const host = element('div', 'chart-host');
	host.dataset.chart = 'yearly';
	host.setAttribute('role', 'img');
	host.setAttribute('aria-label', 'Yearly coding activity heatmap; see data table below');
	scroll.append(host);
	section.append(scroll);
	appendLegend(section);
	appendVisuallyHiddenTable(
		section,
		'Yearly Coding Activity data',
		['Date', 'Coding time'],
		snapshot.yearlyActivity.daily.map((point) => [point.date, formatCompactDuration(point.seconds)]),
	);
	container.append(section);
}

function appendChartHost(parent: HTMLElement, chartName: string, ariaLabel: string): void {
	const host = element('div', 'chart-host chart-host-bars');
	host.dataset.chart = chartName;
	host.setAttribute('role', 'img');
	host.setAttribute('aria-label', ariaLabel);
	parent.append(host);
}

function appendRecentSection(container: HTMLElement, snapshot: StatsSnapshot): void {
	const { figure, body } = chartFigure(
		'Coding Activity (Last 30 Days)',
		`Total: ${formatCompactDuration(snapshot.recentActivity.totalSeconds)}`,
	);
	appendChartHost(
		body,
		'recent',
		`Daily coding activity bar chart for the last 30 days; total ${formatCompactDuration(snapshot.recentActivity.totalSeconds)}. See data table.`,
	);
	appendVisuallyHiddenTable(
		body,
		'Coding Activity (Last 30 Days) data',
		['Date', 'Coding time'],
		snapshot.recentActivity.daily.map((point) => [point.date, formatCompactDuration(point.seconds)]),
	);
	container.append(figure);
}

function appendWeekHourSection(container: HTMLElement, points: readonly WeekHourPoint[]): void {
	const { figure, body } = chartFigure(
		'Weekly Coding Activity by Hour',
		'Average per weekday-hour cell over the session date span.',
	);
	const scroll = element('div', 'heatmap-scroll');
	const host = element('div', 'chart-host');
	host.dataset.chart = 'week-hour';
	host.setAttribute('aria-hidden', 'true');
	scroll.append(host);
	body.append(scroll);
	appendLegend(body);
	appendWeekHourAccessibilityLayer(body, points);
	container.append(figure);
}

function appendHourlySection(container: HTMLElement, hours: readonly HourlyPoint[], activeDays: number): void {
	const { figure, body } = chartFigure('Average Hourly Coding Duration', `Based on ${activeDays} active days`);
	appendChartHost(
		body,
		'hourly',
		`Average hourly coding duration across 24 hours, based on ${activeDays} active days. See data table.`,
	);
	appendVisuallyHiddenTable(
		body,
		'Average Hourly Coding Duration data',
		['Hour', 'Average'],
		hours.map((point) => [formatHour(point.hour), formatCompactDuration(point.averageSeconds)]),
	);
	container.append(figure);
}

interface BarListItem {
	readonly label: string;
	readonly durationLabel: string;
	readonly percentLabel: string;
	readonly barPercent: number;
	readonly className: string;
	readonly folded: readonly FoldedEntry[];
}

function appendBarList(container: HTMLElement, items: readonly BarListItem[]): void {
	if (items.length === 0) {
		container.append(element('p', 'subtext', 'No recorded activity.'));
		return;
	}
	const list = element('div', 'bar-list');
	for (const item of items) {
		const row = element('div', `bar-row ${item.className}`);
		if (item.folded.length > 0) {
			const summary = foldedTooltip(item.folded);
			row.classList.add('has-folded');
			row.tabIndex = 0;
			row.title = summary;
			row.setAttribute(
				'aria-label',
				`${item.label}: ${item.durationLabel} (${item.percentLabel}). ${summary}`,
			);
		}
		const name = element('span', 'bar-name', item.label);
		name.title = item.label;
		const percent = element('span', 'bar-percent', item.percentLabel);
		const duration = element('span', 'bar-duration', item.durationLabel);
		const track = element('div', `bar-track ${item.className}`);
		track.setAttribute('aria-hidden', 'true');
		const fill = element('div', item.barPercent > 0 ? 'bar-fill bar-fill-nonzero' : 'bar-fill');
		fill.style.width = `${Math.max(0, Math.min(100, item.barPercent))}%`;
		track.append(fill);
		row.append(name, percent, duration, track);
		list.append(row);
	}
	container.append(list);
}

function appendDistributionSection(
	container: HTMLElement,
	caption: string,
	entries: readonly DistributionEntry[],
	noun: 'language' | 'project',
): void {
	const { figure, body } = chartFigure(caption);
	const bars = buildDistributionBars(entries);
	appendBarList(
		body,
		bars.map((bar) => ({
			label: bar.name.length > 0 ? bar.name : '(blank)',
			durationLabel: bar.durationLabel,
			percentLabel: bar.percentLabel,
			barPercent: bar.barPercent,
			className: 'dist',
			folded: bar.folded,
		})),
	);
	if (bars.length > 0) {
		const footer = element('p', 'distribution-footer');
		const count = `${entries.length} ${entries.length === 1 ? noun : `${noun}s`}`;
		footer.append(element('span', 'distribution-count', count));
		const hint = element('span', 'distribution-scroll-hint', '· Scroll for more');
		hint.hidden = true;
		footer.append(hint);
		body.append(footer);
	}
	container.append(figure);
}

function appendTimeOfDaySection(container: HTMLElement, entries: readonly DistributionEntry[]): void {
	const { figure, body } = chartFigure('Time of Day Distribution', 'Share of the day across four fixed time bands.');
	const bars = buildTimeOfDayBars(entries);
	const total = bars.reduce((sum, bar) => sum + bar.seconds, 0);
	if (total <= 0) {
		body.append(element('p', 'subtext', 'No recorded activity.'));
	} else {
		const described = bars
			.filter((bar) => bar.seconds > 0)
			.map((bar) => `${bar.name} (${bar.rangeLabel}) ${bar.percentLabel}, ${bar.durationLabel}`)
			.join('; ');
		const strip = element('div', 'time-strip');
		strip.setAttribute('role', 'img');
		strip.setAttribute('aria-label', `Time of day distribution: ${described}`);
		for (const bar of bars) {
			if (bar.seconds <= 0) {
				continue;
			}
			const segment = element('span', `time-seg time-${bar.name.toLowerCase()}`);
			segment.style.flexGrow = String(bar.seconds);
			segment.title = `${bar.name} (${bar.rangeLabel}): ${bar.percentLabel} · ${bar.durationLabel}`;
			strip.append(segment);
		}
		const legend = element('div', 'time-legend');
		for (const bar of bars) {
			const item = element('div', `time-legend-item time-${bar.name.toLowerCase()}`);
			const head = element('div', 'time-legend-head');
			head.append(
				element('span', 'time-swatch'),
				element('span', 'time-legend-name', bar.name),
				element('span', 'time-legend-range', bar.rangeLabel),
			);
			item.append(
				head,
				element('div', 'time-legend-percent', bar.percentLabel),
				element('div', 'time-legend-duration', bar.durationLabel),
			);
			legend.append(item);
		}
		body.append(strip, legend);
	}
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
	disposeCharts();
	disposeDistributionScrolling();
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
		extractSection((host) => appendDistributionSection(host, 'Language Distribution', snapshot.languages, 'language')),
		extractSection((host) => appendDistributionSection(host, 'Project Distribution', snapshot.projects, 'project')),
	);
	const timeOfDaySection = extractSection((host) => appendTimeOfDaySection(host, snapshot.timeOfDay));
	layout.append(summarySection, yearlySection, recentSection, hourGrid, distributionGrid, timeOfDaySection);
	app.data.replaceChildren(layout);
	renderCharts(layout, snapshot);
	setupDistributionScrolling(layout);
}
