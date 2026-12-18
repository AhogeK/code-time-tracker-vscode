import * as assert from 'assert';
import type { StatsSnapshot, SummaryStats } from '../stats/models';
import { toWallClockMs } from '../stats/time-range';
import type { OwnerScope } from '../storage/models';
import { createStatsProvider, type StatsRpcClient } from '../ui/stats-provider';

const OWNER: OwnerScope = { kind: 'unbound' };

const SUMMARY: SummaryStats = {
	today: 1,
	dailyAverage: 2,
	thisWeek: 3,
	thisMonth: 4,
	thisYear: 5,
	total: 6,
};

function fakeSnapshot(): StatsSnapshot {
	const daily = (count: number, start: number) =>
		Array.from({ length: count }, (_, index) => {
			const date = new Date(Date.UTC(2024, 11, start + index));
			const pad = (value: number): string => String(value).padStart(2, '0');
			return {
				date: `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`,
				seconds: 0,
			};
		});
	return {
		summary: SUMMARY,
		yearlyActivity: { daily: daily(366, 10), activeDays: 0, streaks: { current: 0, max: 0 } },
		recentActivity: { daily: daily(30, 342), totalSeconds: 0 },
		weekHour: { points: [], weekdayCounts: [] },
		hourly: {
			hours: Array.from({ length: 24 }, (_, hour) => ({ hour, averageSeconds: 0 })),
			activeDays: 0,
		},
		languages: [],
		projects: [],
		timeOfDay: [],
	};
}

function recordingClient(): {
	client: StatsRpcClient;
	events: string[];
	summaryCalls: { owner: OwnerScope; nowMs: number; projectName?: string }[];
	viewCalls: { owner: OwnerScope; nowMs: number; projectName?: string }[];
} {
	const events: string[] = [];
	const summaryCalls: { owner: OwnerScope; nowMs: number; projectName?: string }[] = [];
	const viewCalls: { owner: OwnerScope; nowMs: number; projectName?: string }[] = [];
	const client: StatsRpcClient = {
		async initialize() {
			events.push('initialize');
		},
		async computeStatsSummary(owner, nowMs, projectName) {
			events.push('summary');
			summaryCalls.push({ owner, nowMs, projectName });
			return SUMMARY;
		},
		async computeStatsViewSnapshot(owner, nowMs, projectName) {
			events.push('viewSnapshot');
			viewCalls.push({ owner, nowMs, projectName });
			return fakeSnapshot();
		},
	};
	return { client, events, summaryCalls, viewCalls };
}

suite('Stats provider gateway', () => {
	test('should initialize before summary and pass wall-clock nowMs plus the project filter', async () => {
		const { client, events, summaryCalls } = recordingClient();
		const epoch = new Date(2025, 11, 10, 12, 30, 0).getTime();
		const provider = createStatsProvider(client, () => epoch);
		const summary = await provider.summary(OWNER, 'demo');
		assert.deepStrictEqual(events, ['initialize', 'summary']);
		assert.strictEqual(summary, SUMMARY);
		assert.deepStrictEqual(summaryCalls, [
			{ owner: OWNER, nowMs: toWallClockMs(new Date(epoch)), projectName: 'demo' },
		]);
	});

	test('should return a real-epoch generatedAt from after the snapshot response', async () => {
		const { client, events, viewCalls } = recordingClient();
		const times = [
			new Date(2025, 11, 10, 23, 59, 59).getTime(),
			new Date(2025, 11, 11, 0, 0, 1).getTime(),
		];
		let call = 0;
		const provider = createStatsProvider(client, () => times[Math.min(call++, times.length - 1)]);
		const result = await provider.viewSnapshot(OWNER);
		assert.deepStrictEqual(events, ['initialize', 'viewSnapshot']);
		assert.strictEqual(result.generatedAtMs, times[1]);
		assert.deepStrictEqual(viewCalls, [
			{ owner: OWNER, nowMs: toWallClockMs(new Date(times[0])), projectName: undefined },
		]);
		assert.strictEqual(result.snapshot.summary.today, 1);
	});

	test('should propagate initialization failure without issuing the stats RPC', async () => {
		const events: string[] = [];
		const client: StatsRpcClient = {
			async initialize() {
				events.push('initialize');
				throw new Error('boom');
			},
			async computeStatsSummary() {
				events.push('summary');
				return SUMMARY;
			},
			async computeStatsViewSnapshot() {
				events.push('viewSnapshot');
				return fakeSnapshot();
			},
		};
		const provider = createStatsProvider(client);
		await assert.rejects(() => provider.summary(OWNER), /boom/);
		await assert.rejects(() => provider.viewSnapshot(OWNER), /boom/);
		assert.deepStrictEqual(events, ['initialize', 'initialize']);
	});
});
