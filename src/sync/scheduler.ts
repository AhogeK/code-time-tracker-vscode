import { toAppError } from '../common/errors';
import { errorLogTag, type Logger } from '../common/logger';
import type { SyncRunResult, SyncSkipReason } from './coordinator';
import { isTerminalSyncError } from './error-classification';

export { isTerminalSyncError };

export type SyncTriggerSource = 'timer' | 'manual' | 'bind' | 'settings' | 'project';

export interface SyncSchedulerSettings {
	readonly syncEnabled: boolean;
	readonly syncIntervalMinutes: number;
}

export interface SyncSchedulerTimers {
	setTimeout(callback: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
}

export interface SyncSchedulerDeps {
	readonly getSettings: () => SyncSchedulerSettings;
	readonly syncOnce: () => Promise<SyncRunResult>;
	readonly now?: () => Date;
	readonly timers?: SyncSchedulerTimers;
	readonly logger?: Pick<Logger, 'debug' | 'info' | 'warn'>;
}

export interface SyncScheduler {
	start(): void;
	reschedule(): void;
	triggerNow(source: SyncTriggerSource): Promise<SyncRunResult>;
	dispose(): void;
}

const MAX_BACKOFF_CAP_MS = 60 * 60 * 1000;

function intervalMsFrom(settings: SyncSchedulerSettings): number {
	const minutes = settings.syncIntervalMinutes;
	if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
		return 0;
	}
	return minutes * 60_000;
}

function skipped(reason: SyncSkipReason): SyncRunResult {
	return { outcome: 'skipped', reason };
}

const defaultTimers: SyncSchedulerTimers = {
	setTimeout: (callback, ms) => setTimeout(callback, ms),
	clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

export function createSyncScheduler(deps: SyncSchedulerDeps): SyncScheduler {
	const timers = deps.timers ?? defaultTimers;

	let disposed = false;
	let timer: unknown;
	let armed = false;
	let generation = 0;
	let consecutiveFailures = 0;
	let terminalStop = false;

	const clearTimer = (): void => {
		if (!armed) {
			return;
		}
		armed = false;
		const handle = timer;
		timer = undefined;
		timers.clearTimeout(handle);
	};

	const arm = (delayMs: number): void => {
		clearTimer();
		if (disposed) {
			return;
		}
		const gen = ++generation;
		const handle = timers.setTimeout(() => {
			if (gen !== generation) {
				return;
			}
			timer = undefined;
			armed = false;
			void runTimer(gen);
		}, delayMs);
		(handle as { unref?: () => void } | undefined)?.unref?.();
		timer = handle;
		armed = true;
	};

	const delayFor = (result: SyncRunResult): number => {
		const base = intervalMsFrom(deps.getSettings());
		const cap = Math.max(base, MAX_BACKOFF_CAP_MS);
		if (result.outcome !== 'failed') {
			return base;
		}
		const retryAfter = result.error.retryAfterMs;
		if (retryAfter !== undefined && Number.isFinite(retryAfter)) {
			return Math.min(Math.max(base, retryAfter), cap);
		}
		const exponent = Math.min(Math.max(consecutiveFailures - 1, 0), 6);
		return Math.min(base * 2 ** exponent, cap);
	};

	const updateFailureState = (result: SyncRunResult): void => {
		if (result.outcome === 'completed') {
			consecutiveFailures = 0;
			terminalStop = false;
		} else if (result.outcome === 'failed') {
			consecutiveFailures += 1;
			if (isTerminalSyncError(result.error)) {
				terminalStop = true;
				deps.logger?.warn('Sync stopped after a terminal error.', errorLogTag(result.error));
			}
		}
	};

	const logSkipped = (reason: SyncSkipReason): void => {
		deps.logger?.debug(`Sync round skipped (reason=${reason}).`);
	};

	const armNext = (result: SyncRunResult): void => {
		if (disposed || terminalStop) {
			return;
		}
		const settings = deps.getSettings();
		const base = intervalMsFrom(settings);
		if (!settings.syncEnabled || base <= 0) {
			return;
		}
		if (result.outcome === 'skipped') {
			if (result.reason !== 'busy') {
				return;
			}
			arm(base);
			return;
		}
		const delay = delayFor(result);
		if (result.outcome === 'failed' && !terminalStop) {
			deps.logger?.debug(`Sync retry scheduled (delayMs=${delay}).`);
		}
		arm(delay);
	};

	const runOnce = async (): Promise<SyncRunResult> => {
		try {
			return await deps.syncOnce();
		} catch (error: unknown) {
			return { outcome: 'failed', error: toAppError(error) };
		}
	};

	const runTimer = async (gen: number): Promise<void> => {
		const result = await runOnce();
		if (gen !== generation || disposed) {
			return;
		}
		if (result.outcome === 'skipped') {
			logSkipped(result.reason);
		}
		updateFailureState(result);
		armNext(result);
	};

	const reschedule = (): void => {
		generation += 1;
		clearTimer();
		terminalStop = false;
		consecutiveFailures = 0;
		if (disposed) {
			return;
		}
		const settings = deps.getSettings();
		const intervalMs = intervalMsFrom(settings);
		if (!settings.syncEnabled || intervalMs <= 0) {
			return;
		}
		arm(intervalMs);
	};

	const triggerNow = async (source: SyncTriggerSource): Promise<SyncRunResult> => {
		if (disposed) {
			logSkipped('disposed');
			return skipped('disposed');
		}
		if (source === 'manual') {
			terminalStop = false;
			consecutiveFailures = 0;
		}
		const result = await runOnce();
		if (disposed) {
			return result;
		}
		if (result.outcome === 'skipped') {
			logSkipped(result.reason);
		}
		updateFailureState(result);
		if (terminalStop) {
			generation += 1;
			clearTimer();
		} else if (source === 'manual' && !armed) {
			const settings = deps.getSettings();
			if (settings.syncEnabled && intervalMsFrom(settings) > 0) {
				const delay = delayFor(result);
				if (result.outcome === 'failed') {
					deps.logger?.debug(`Sync retry scheduled (delayMs=${delay}).`);
				}
				arm(delay);
			}
		}
		return result;
	};

	return {
		start(): void {
			reschedule();
		},
		reschedule,
		triggerNow,
		dispose(): void {
			if (disposed) {
				return;
			}
			disposed = true;
			generation += 1;
			clearTimer();
			deps.logger?.debug('Sync scheduler disposed.');
		},
	};
}
