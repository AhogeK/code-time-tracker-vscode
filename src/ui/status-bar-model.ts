import { escapeMarkdownInline, formatClockDuration } from '../common/duration';
import type { StatusBarPeriod } from '../common/settings';
import type { SummaryStats } from '../stats/models';
import { periodRange, toWallClockMs } from '../stats/time-range';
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
const MAX_SYNC_LINE_CHARS = 200;

export interface StatusBarContent {
	readonly text: string;
	readonly tooltip: string;
	/** True when the value refers to the current project only and no project is resolvable. */
	readonly noActiveProject: boolean;
}

function sanitizeSyncLine(value: string | undefined): string | undefined {
	if (typeof value !== 'string') {
		return undefined;
	}
	const flattened = value
		.replace(/[\u0000-\u001f\u007f]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	if (flattened.length === 0) {
		return undefined;
	}
	const codePoints = Array.from(flattened);
	return (codePoints.length > MAX_SYNC_LINE_CHARS
		? codePoints.slice(0, MAX_SYNC_LINE_CHARS).join('')
		: codePoints.join('')
	).trim();
}

/** Builds the status bar label/tooltip; when `currentProjectOnly` has no project the value is 0. */
export function buildStatusBarContent(
	period: StatusBarPeriod,
	summary: SummaryStats,
	options: {
		readonly currentProjectOnly: boolean;
		readonly projectName?: string;
		readonly syncLine?: string;
		/** Seconds of the running session that the summary does not include yet. */
		readonly liveSeconds?: number;
	},
): StatusBarContent {
	const label = STATUS_BAR_PERIOD_LABELS[period];
	const noActiveProject = options.currentProjectOnly && options.projectName === undefined;
	const live = Number.isFinite(options.liveSeconds) ? Math.max(0, Math.floor(options.liveSeconds ?? 0)) : 0;
	const seconds = noActiveProject ? 0 : summary[period] + live;
	const text = `${label}: ${formatClockDuration(seconds)}`;
	const scope = options.currentProjectOnly
		? options.projectName !== undefined
			? `Project: ${escapeMarkdownInline(options.projectName)}`
			: 'Current project only — no active file project.'
		: 'All projects';
	const baseTooltip = `Code Time Tracker — ${label} · ${scope}\nComputed locally from the shared database. Click to change the tracked period.`;
	const syncLine = sanitizeSyncLine(options.syncLine);
	const tooltip = syncLine === undefined ? baseTooltip : `${baseTooltip}\n${syncLine}`;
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

/**
 * Seconds the running session contributes to a period right now, on the same naive local
 * wall-clock timeline the summary uses (so DST days agree with the stored row). The span starts
 * after the last persisted checkpoint (the summary already includes everything up to it), is
 * clipped to the current period window, and ends at last activity plus the idle threshold so an
 * idle session stops counting.
 */
export function liveSeconds(
	period: StatusBarPeriod,
	nowEpochMs: number,
	session: {
		readonly startTimeMs: number;
		readonly lastActivityMs: number;
		readonly lastPersistedEndMs?: number;
	},
	idleThresholdMs: number,
): number {
	if (!Number.isFinite(nowEpochMs) || !Number.isFinite(session.startTimeMs) || !Number.isFinite(session.lastActivityMs)) {
		return 0;
	}
	const threshold = Number.isFinite(idleThresholdMs) ? Math.max(0, idleThresholdMs) : 0;
	const wall = (epochMs: number): number => toWallClockMs(new Date(epochMs));
	const wallNow = wall(nowEpochMs);
	// Add the threshold on the real timeline first: the tracker finalizes at
	// lastActivityMs + threshold and formats that local time, which is what the row stores.
	const end = Math.min(wallNow, wall(session.lastActivityMs + threshold));
	let from = wall(session.startTimeMs);
	if (period !== 'total') {
		// Same window start the summary clips with (naive wall-clock range).
		from = Math.max(from, periodRange(period, wallNow).startMs);
	}
	if (session.lastPersistedEndMs !== undefined && Number.isFinite(session.lastPersistedEndMs)) {
		from = Math.max(from, wall(session.lastPersistedEndMs));
	}
	if (end <= from) {
		return 0;
	}
	return Math.floor((end - from) / 1000);
}

/** Chooses the configuration write target for status bar settings: workspace override or Global. */
export function settingsUpdateTarget(inspected: { readonly workspaceValue?: unknown }): 'workspace' | 'global' {
	return inspected.workspaceValue !== undefined ? 'workspace' : 'global';
}
