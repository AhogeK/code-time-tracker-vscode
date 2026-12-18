import { escapeMarkdownInline, formatClockDuration } from '../common/duration';
import type { StatusBarPeriod } from '../common/settings';
import type { SummaryStats } from '../stats/models';
import type { PublicFailure } from './public-errors';

export const STATUS_BAR_PERIOD_LABELS: Readonly<Record<StatusBarPeriod, string>> = {
	total: 'Total',
	today: 'Today',
	thisWeek: 'This Week',
	thisMonth: 'This Month',
	thisYear: 'This Year',
};

export const STATUS_BAR_LOADING_TEXT = 'Code Time Tracker — loading…';
export const STATUS_BAR_LOADING_TOOLTIP = 'Loading local statistics…';
export const STATUS_BAR_UNAVAILABLE_TEXT = 'Code Time Tracker: unavailable';

export interface StatusBarContent {
	readonly text: string;
	readonly tooltip: string;
	/** True when the value refers to the current project only and no project is resolvable. */
	readonly noActiveProject: boolean;
}

/** Builds the status bar label/tooltip; when `currentProjectOnly` has no project the value is 0. */
export function buildStatusBarContent(
	period: StatusBarPeriod,
	summary: SummaryStats,
	options: { readonly currentProjectOnly: boolean; readonly projectName?: string },
): StatusBarContent {
	const label = STATUS_BAR_PERIOD_LABELS[period];
	const noActiveProject = options.currentProjectOnly && options.projectName === undefined;
	const seconds = noActiveProject ? 0 : summary[period];
	const text = `${label}: ${formatClockDuration(seconds)}`;
	const scope = options.currentProjectOnly
		? options.projectName !== undefined
			? `Project: ${escapeMarkdownInline(options.projectName)}`
			: 'Current project only — no active file project.'
		: 'All projects';
	const tooltip = `Code Time Tracker — ${label} · ${scope}\nComputed locally from the shared database. Click to change the tracked period.`;
	return { text, tooltip, noActiveProject };
}

/** Builds the unavailable status bar content using only fixed public failure text. */
export function buildUnavailableStatus(failure: PublicFailure): { readonly text: string; readonly tooltip: string } {
	return {
		text: STATUS_BAR_UNAVAILABLE_TEXT,
		tooltip: `Code Time Tracker could not read local statistics. ${failure.message}\nClick to open the menu.`,
	};
}

/**
 * Next real-epoch millisecond boundary of a status bar period in the host's local calendar.
 * Uses local `Date` constructors so DST transitions produce 23/25 h days automatically.
 * Returns undefined for `total` (no boundary) or an invalid timestamp.
 */
export function nextBoundaryEpochMs(period: StatusBarPeriod, nowEpochMs: number): number | undefined {
	if (!Number.isFinite(nowEpochMs)) {
		return undefined;
	}
	const now = new Date(nowEpochMs);
	if (Number.isNaN(now.getTime())) {
		return undefined;
	}
	switch (period) {
		case 'total':
			return undefined;
		case 'today':
			return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
		case 'thisWeek': {
			const daysSinceMonday = (now.getDay() + 6) % 7;
			const nextMonday = new Date(
				now.getFullYear(),
				now.getMonth(),
				now.getDate() - daysSinceMonday + 7,
			);
			return nextMonday.getTime();
		}
		case 'thisMonth':
			return new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime();
		case 'thisYear':
			return new Date(now.getFullYear() + 1, 0, 1).getTime();
	}
}

/** Chooses the configuration write target for status bar settings: workspace override or Global. */
export function settingsUpdateTarget(inspected: { readonly workspaceValue?: unknown }): 'workspace' | 'global' {
	return inspected.workspaceValue !== undefined ? 'workspace' : 'global';
}
