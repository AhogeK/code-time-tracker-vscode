import * as vscode from 'vscode';
import { onDidChangeSettings } from '../common/config';
import type { ExtensionSettings, StatusBarPeriod } from '../common/settings';
import type { SummaryStats } from '../stats/models';
import type { OwnerScope } from '../storage/models';
import { projectPublicFailure, type PublicFailure } from './public-errors';
import {
	STATUS_BAR_LOADING_TEXT,
	STATUS_BAR_LOADING_TOOLTIP,
	buildStatusBarContent,
	buildUnavailableStatus,
	nextBoundaryEpochMs,
} from './status-bar-model';
import type { StatsProvider } from './stats-provider';
import type { SyncStatusSummary } from './sync-status-model';
import { STATUS_BAR_MENU_COMMAND } from './commands';

export const STATUS_REFRESH_INTERVAL_MS = 30_000;
export const MAX_TIMER_DELAY_MS = 2_147_483_647;
export const EDITOR_DEBOUNCE_MS = 250;
export const LIVE_TICK_INTERVAL_MS = 1_000;

export interface StatusBarScheduler {
	setTimeout(callback: () => void, delayMs: number): unknown;
	clearTimeout(handle: unknown): void;
}

const nodeScheduler: StatusBarScheduler = {
	setTimeout: (callback, delayMs) => {
		const handle = setTimeout(callback, delayMs);
		handle.unref();
		return handle;
	},
	clearTimeout: (handle) => {
		clearTimeout(handle as ReturnType<typeof setTimeout>);
	},
};

export interface StatusBarItemLike {
	name: string | undefined;
	text: string;
	tooltip: string | vscode.MarkdownString | undefined;
	command: string | vscode.Command | undefined;
	backgroundColor: vscode.ThemeColor | undefined;
	show(): void;
	hide(): void;
	dispose(): void;
}

interface DisposableLike {
	dispose(): void;
}

interface RunOutcome {
	readonly applied: boolean;
	readonly failure: PublicFailure | undefined;
}

export interface StatusBarControllerOptions {
	readonly provider: Pick<StatsProvider, 'summary'>;
	readonly owner: () => OwnerScope;
	readonly getSettings: () => ExtensionSettings;
	readonly getProjectName: () => string | undefined;
	readonly createItem?: () => StatusBarItemLike;
	readonly scheduler?: StatusBarScheduler;
	readonly nowEpoch?: () => number;
	readonly subscribeSettings?: (listener: () => void) => DisposableLike;
	readonly subscribeActiveEditor?: (listener: () => void) => DisposableLike;
	readonly onInfo?: (message: string) => void;
	readonly onWarn?: (message: string) => void;
	readonly commandId?: string;
	readonly getSyncStatus?: () => Promise<SyncStatusSummary | undefined>;
	/** Seconds of the running session for a period at the given real epoch; projectName is set for current-project mode. */
	readonly getLiveSeconds?: (period: StatusBarPeriod, nowEpochMs: number, projectName?: string) => number;
	/** Called on the periodic and boundary timers so other surfaces can refresh with the bar. */
	readonly onSurfaceRefresh?: () => void;
}

/**
 * Markdown tooltip built only from fixed Markdown-safe prose and escaped inline project names
 * (see `escapeMarkdownInline`), with HTML and command links disabled.
 */
function toTooltip(text: string): vscode.MarkdownString {
	const markdown = new vscode.MarkdownString(text);
	markdown.supportHtml = false;
	markdown.isTrusted = false;
	return markdown;
}

/**
 * Status bar item for local statistics: single-flight summary refreshes with one queued rerun,
 * real-epoch boundary/periodic timers, editor-debounce for current-project mode, unavailable
 * state with recovery through the stats provider's initialize retry, and clean disposal.
 */
export class StatusBarController {
	private readonly item: StatusBarItemLike;
	private readonly scheduler: StatusBarScheduler;
	private readonly nowEpoch: () => number;
	private readonly settingsSubscription: DisposableLike;
	private readonly editorSubscription: DisposableLike;
	private disposed = false;
	private generation = 0;
	private running: Promise<RunOutcome> | undefined;
	private rerunRequested = false;
	private waiters: ((failure: PublicFailure | undefined) => void)[] = [];
	private healthKey = 'ok';
	private boundaryHandle: unknown;
	private boundaryTarget: number | undefined;
	private periodicHandle: unknown;
	private debounceHandle: unknown;
	private liveHandle: unknown;
	private lastRendered:
		| {
				readonly summary: SummaryStats;
				readonly currentProjectOnly: boolean;
				readonly projectName?: string;
				readonly syncLine?: string;
		  }
		| undefined;

	constructor(private readonly options: StatusBarControllerOptions) {
		this.scheduler = options.scheduler ?? nodeScheduler;
		this.nowEpoch = options.nowEpoch ?? (() => Date.now());
		const createItem =
			options.createItem ??
			((): StatusBarItemLike =>
				vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100));
		this.item = createItem();
		this.item.name = 'Code Time Tracker';
		this.item.command = options.commandId ?? STATUS_BAR_MENU_COMMAND;
		this.item.text = STATUS_BAR_LOADING_TEXT;
		this.item.tooltip = toTooltip(STATUS_BAR_LOADING_TOOLTIP);
		this.item.show();

		const subscribeSettings =
			options.subscribeSettings ??
			((listener: () => void) => onDidChangeSettings(() => listener()));
		const subscribeActiveEditor =
			options.subscribeActiveEditor ??
			((listener: () => void) => vscode.window.onDidChangeActiveTextEditor(() => listener()));
		this.settingsSubscription = subscribeSettings(() => this.handleSettingsChanged());
		this.editorSubscription = subscribeActiveEditor(() => this.handleActiveEditorChanged());

		this.armBoundaryTimer();
		this.schedulePeriodicRefresh();
		if (options.getLiveSeconds !== undefined) {
			this.scheduleLiveTick();
		}
		void this.refresh();
	}

	/** Requests a serialized refresh; resolves with the public failure of the applied run, if any. */
	refresh(): Promise<PublicFailure | undefined> {
		if (this.disposed) {
			return Promise.resolve(undefined);
		}
		this.generation += 1;
		const result = new Promise<PublicFailure | undefined>((resolve) => {
			this.waiters.push(resolve);
		});
		if (this.running !== undefined) {
			this.rerunRequested = true;
		} else {
			this.startRun();
		}
		return result;
	}

	/** Releases timers, listeners and the status bar item; idempotent. */
	dispose(): void {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		this.generation += 1;
		this.rerunRequested = false;
		if (this.boundaryHandle !== undefined) {
			this.scheduler.clearTimeout(this.boundaryHandle);
			this.boundaryHandle = undefined;
		}
		this.boundaryTarget = undefined;
		if (this.periodicHandle !== undefined) {
			this.scheduler.clearTimeout(this.periodicHandle);
			this.periodicHandle = undefined;
		}
		if (this.debounceHandle !== undefined) {
			this.scheduler.clearTimeout(this.debounceHandle);
			this.debounceHandle = undefined;
		}
		if (this.liveHandle !== undefined) {
			this.scheduler.clearTimeout(this.liveHandle);
			this.liveHandle = undefined;
		}
		this.lastRendered = undefined;
		this.settingsSubscription.dispose();
		this.editorSubscription.dispose();
		this.resolveWaiters(undefined);
		this.item.dispose();
	}

	private startRun(): void {
		const run = this.runOnce();
		this.running = run;
		void run.then((outcome) => this.finishRun(run, outcome));
	}

	private finishRun(run: Promise<RunOutcome>, outcome: RunOutcome): void {
		if (this.running !== run) {
			return;
		}
		this.running = undefined;
		if (this.disposed) {
			this.resolveWaiters(undefined);
			return;
		}
		if (this.rerunRequested) {
			this.rerunRequested = false;
			this.startRun();
			return;
		}
		this.resolveWaiters(outcome.applied ? outcome.failure : undefined);
	}

	private resolveWaiters(failure: PublicFailure | undefined): void {
		const waiters = this.waiters.splice(0);
		for (const resolve of waiters) {
			resolve(failure);
		}
	}

	private async runOnce(): Promise<RunOutcome> {
		const generation = this.generation;
		const settings = this.options.getSettings();
		const projectName = settings.statusBarCurrentProjectOnly
			? this.options.getProjectName()
			: undefined;
		let syncPromise: Promise<SyncStatusSummary | undefined>;
		try {
			syncPromise = Promise.resolve(this.options.getSyncStatus?.()).catch(() => undefined);
		} catch {
			syncPromise = Promise.resolve(undefined);
		}
		try {
			const summary = await this.options.provider.summary(this.options.owner(), projectName);
			const sync = await syncPromise;
			if (this.disposed || generation !== this.generation) {
				return { applied: false, failure: undefined };
			}
			const live =
				this.options.getLiveSeconds?.(
					settings.statusBarPeriod,
					this.nowEpoch(),
					settings.statusBarCurrentProjectOnly ? projectName : undefined,
				) ?? 0;
			const content = buildStatusBarContent(settings.statusBarPeriod, summary, {
				currentProjectOnly: settings.statusBarCurrentProjectOnly,
				projectName,
				...(sync === undefined ? {} : { syncLine: sync.tooltipLine }),
				liveSeconds: live,
			});
			this.lastRendered = {
				summary,
				currentProjectOnly: settings.statusBarCurrentProjectOnly,
				...(projectName === undefined ? {} : { projectName }),
				...(sync === undefined ? {} : { syncLine: sync.tooltipLine }),
			};
			this.item.text = content.text;
			this.item.tooltip = toTooltip(content.tooltip);
			this.item.backgroundColor = undefined;
			this.updateHealthLog(true);
			return { applied: true, failure: undefined };
		} catch (error: unknown) {
			const failure = projectPublicFailure(error);
			if (this.disposed || generation !== this.generation) {
				return { applied: false, failure: undefined };
			}
			this.lastRendered = undefined;
			const content = buildUnavailableStatus(failure);
			this.item.text = content.text;
			this.item.tooltip = toTooltip(content.tooltip);
			this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
			this.updateHealthLog(false, failure);
			return { applied: true, failure };
		}
	}

	private updateHealthLog(success: boolean, failure?: PublicFailure): void {
		const key = success ? 'ok' : failure?.code ?? 'UNKNOWN';
		if (key === this.healthKey) {
			return;
		}
		this.healthKey = key;
		if (success) {
			this.options.onInfo?.('Local statistics are available.');
		} else {
			this.options.onWarn?.(`Local statistics are unavailable (${key}).`);
		}
	}

	private handleSettingsChanged(): void {
		if (this.disposed) {
			return;
		}
		this.armBoundaryTimer();
		void this.refresh();
	}

	private handleActiveEditorChanged(): void {
		if (this.disposed) {
			return;
		}
		if (!this.options.getSettings().statusBarCurrentProjectOnly) {
			return;
		}
		if (this.debounceHandle !== undefined) {
			this.scheduler.clearTimeout(this.debounceHandle);
			this.debounceHandle = undefined;
		}
		this.debounceHandle = this.scheduler.setTimeout(() => {
			this.debounceHandle = undefined;
			if (!this.disposed) {
				void this.refresh();
			}
		}, EDITOR_DEBOUNCE_MS);
	}

	private schedulePeriodicRefresh(): void {
		if (this.disposed) {
			return;
		}
		this.periodicHandle = this.scheduler.setTimeout(() => {
			this.periodicHandle = undefined;
			if (this.disposed) {
				return;
			}
			void this.refresh();
			this.options.onSurfaceRefresh?.();
			this.schedulePeriodicRefresh();
		}, STATUS_REFRESH_INTERVAL_MS);
	}

	/** Re-renders the cached summary with the running session once a second, without DB reads. */
	private scheduleLiveTick(): void {
		if (this.disposed) {
			return;
		}
		this.liveHandle = this.scheduler.setTimeout(() => {
			this.liveHandle = undefined;
			if (this.disposed) {
				return;
			}
			this.renderLive();
			this.scheduleLiveTick();
		}, LIVE_TICK_INTERVAL_MS);
	}

	private renderLive(): void {
		const rendered = this.lastRendered;
		if (rendered === undefined) {
			return;
		}
		const settings = this.options.getSettings();
		const live =
			this.options.getLiveSeconds?.(settings.statusBarPeriod, this.nowEpoch(), rendered.projectName) ?? 0;
		const content = buildStatusBarContent(settings.statusBarPeriod, rendered.summary, {
			currentProjectOnly: rendered.currentProjectOnly,
			...(rendered.projectName === undefined ? {} : { projectName: rendered.projectName }),
			...(rendered.syncLine === undefined ? {} : { syncLine: rendered.syncLine }),
			liveSeconds: live,
		});
		if (content.text !== this.item.text) {
			this.item.text = content.text;
		}
	}

	private armBoundaryTimer(): void {
		if (this.boundaryHandle !== undefined) {
			this.scheduler.clearTimeout(this.boundaryHandle);
			this.boundaryHandle = undefined;
		}
		this.boundaryTarget = undefined;
		if (this.disposed) {
			return;
		}
		const period = this.options.getSettings().statusBarPeriod;
		const boundary = nextBoundaryEpochMs(period, this.nowEpoch());
		if (boundary === undefined) {
			return;
		}
		this.boundaryTarget = boundary;
		this.scheduleBoundaryChunk(boundary);
	}

	private scheduleBoundaryChunk(target: number): void {
		const delay = Math.min(Math.max(target - this.nowEpoch(), 0), MAX_TIMER_DELAY_MS);
		this.boundaryHandle = this.scheduler.setTimeout(() => this.handleBoundaryTimer(), delay);
	}

	private handleBoundaryTimer(): void {
		this.boundaryHandle = undefined;
		if (this.disposed) {
			return;
		}
		const target = this.boundaryTarget;
		if (target === undefined) {
			return;
		}
		if (this.nowEpoch() < target) {
			// Timer fired early or this was a long-delay chunk; re-arm toward the same target.
			this.scheduleBoundaryChunk(target);
			return;
		}
		this.boundaryTarget = undefined;
		void this.refresh();
		this.options.onSurfaceRefresh?.();
		this.armBoundaryTimer();
	}
}
