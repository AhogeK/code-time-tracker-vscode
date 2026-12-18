import type { StatsSnapshot, SummaryStats } from '../stats/models';
import { toWallClockMs } from '../stats/time-range';
import type { OwnerScope } from '../storage/models';

/** Minimal storage surface required by the UI stats gateway. */
export interface StatsRpcClient {
	initialize(): Promise<void>;
	computeStatsSummary(owner: OwnerScope, nowMs: number, projectName?: string): Promise<SummaryStats>;
	computeStatsViewSnapshot(
		owner: OwnerScope,
		nowMs: number,
		projectName?: string,
	): Promise<StatsSnapshot>;
}

export interface StatsViewResult {
	readonly snapshot: StatsSnapshot;
	readonly generatedAtMs: number;
}

/** UI-facing gateway shared by the status bar and the statistics panel. */
export interface StatsProvider {
	summary(owner: OwnerScope, projectName?: string): Promise<SummaryStats>;
	viewSnapshot(owner: OwnerScope, projectName?: string): Promise<StatsViewResult>;
}

/**
 * Wraps the storage client so every UI read retries `initialize()` (recovering after a failed
 * start or worker crash), converts the host clock to naive local wall-clock milliseconds for the
 * RPC `nowMs`, and records a separate real epoch `generatedAtMs` for local display.
 */
export function createStatsProvider(
	client: StatsRpcClient,
	nowEpoch: () => number = () => Date.now(),
): StatsProvider {
	const wallClockNow = (): number => toWallClockMs(new Date(nowEpoch()));
	return {
		async summary(owner, projectName) {
			await client.initialize();
			return client.computeStatsSummary(owner, wallClockNow(), projectName);
		},
		async viewSnapshot(owner, projectName) {
			await client.initialize();
			const snapshot = await client.computeStatsViewSnapshot(owner, wallClockNow(), projectName);
			return { snapshot, generatedAtMs: nowEpoch() };
		},
	};
}
