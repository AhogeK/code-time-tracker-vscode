import * as assert from 'assert';
import * as vscode from 'vscode';
import { AppError } from '../common/errors';
import { DEFAULT_SETTINGS, type ExtensionSettings, type StatusBarPeriod } from '../common/settings';
import type { SummaryStats } from '../stats/models';
import type { OwnerScope } from '../storage/models';
import {
	EDITOR_DEBOUNCE_MS,
	LIVE_TICK_INTERVAL_MS,
	MAX_TIMER_DELAY_MS,
	STATUS_REFRESH_INTERVAL_MS,
	StatusBarController,
	type StatusBarControllerOptions,
	type StatusBarItemLike,
	type StatusBarScheduler,
} from '../ui/status-bar';
import type { SyncStatusSummary } from '../ui/sync-status-model';
import { STATUS_BAR_LOADING_TEXT, nextBoundaryEpochMs } from '../ui/status-bar-model';

const OWNER: OwnerScope = { kind: 'unbound' };

function boundaryDelay(period: Parameters<typeof nextBoundaryEpochMs>[0], now: number): number {
	const boundary = nextBoundaryEpochMs(period, now);
	if (boundary === undefined) {
		throw new Error('expected a boundary for period');
	}
	return boundary - now;
}

function summary(patch: Partial<SummaryStats> = {}): SummaryStats {
	return { today: 0, dailyAverage: 0, thisWeek: 0, thisMonth: 0, thisYear: 0, total: 0, ...patch };
}

interface FakeTask {
	readonly handle: object;
	readonly callback: () => void;
	readonly delayMs: number;
	cleared: boolean;
}

class FakeScheduler implements StatusBarScheduler {
	readonly tasks: FakeTask[] = [];
	setTimeout(callback: () => void, delayMs: number): unknown {
		const task: FakeTask = { handle: {}, callback, delayMs, cleared: false };
		this.tasks.push(task);
		return task.handle;
	}
	clearTimeout(handle: unknown): void {
		const task = this.tasks.find((entry) => entry.handle === handle);
		if (task !== undefined) {
			task.cleared = true;
		}
	}
	active(): FakeTask[] {
		return this.tasks.filter((task) => !task.cleared);
	}
	run(task: FakeTask): void {
		task.cleared = true;
		task.callback();
	}
}

class FakeItem implements StatusBarItemLike {
	name: string | undefined;
	text = '';
	tooltip: string | vscode.MarkdownString | undefined;
	command: string | vscode.Command | undefined;
	backgroundColor: vscode.ThemeColor | undefined;
	shown = 0;
	disposed = 0;
	show(): void {
		this.shown += 1;
	}
	hide(): void {
		// not used
	}
	dispose(): void {
		this.disposed += 1;
	}
}

function tooltipText(item: FakeItem): string {
	const tooltip = item.tooltip;
	assert.ok(tooltip instanceof vscode.MarkdownString);
	// appendText escapes Markdown punctuation and renders spaces as &nbsp;; undo both for assertions.
	return tooltip.value
		.replace(/&nbsp;/g, ' ')
		.replace(/\\([\\`*_{}\[\]()#+\-.!|<>&])/g, '$1');
}

interface PendingSummary {
	readonly resolve: (value: SummaryStats) => void;
	readonly reject: (reason?: unknown) => void;
}

function scenario(
	settings: Partial<ExtensionSettings> = {},
	initialProject?: string,
	getSyncStatus?: () => Promise<SyncStatusSummary | undefined>,
	extras: Pick<StatusBarControllerOptions, 'getLiveSeconds' | 'onSurfaceRefresh'> = {},
) {
	const scheduler = new FakeScheduler();
	const item = new FakeItem();
	let current: ExtensionSettings = { ...DEFAULT_SETTINGS, ...settings };
	let nowEpoch = new Date(2025, 11, 10, 12, 0, 0).getTime();
	let projectName: string | undefined = initialProject;
	let settingsListener: (() => void) | undefined;
	let editorListener: (() => void) | undefined;
	const pending: PendingSummary[] = [];
	const calls: { owner: OwnerScope; projectName?: string }[] = [];
	const infos: string[] = [];
	const warns: string[] = [];
	const subscriptions = { settings: 0, editor: 0 };
	const options: StatusBarControllerOptions = {
		provider: {
			summary: (owner, requestedProject) => {
				calls.push(
					requestedProject === undefined
						? { owner }
						: { owner, projectName: requestedProject },
				);
				return new Promise<SummaryStats>((resolve, reject) => {
					pending.push({ resolve, reject });
				});
			},
		},
		owner: () => OWNER,
		getSettings: () => current,
		getProjectName: () => projectName,
		createItem: () => item,
		scheduler,
		nowEpoch: () => nowEpoch,
		subscribeSettings: (listener) => {
			settingsListener = listener;
			return {
				dispose: () => {
					subscriptions.settings += 1;
				},
			};
		},
		subscribeActiveEditor: (listener) => {
			editorListener = listener;
			return {
				dispose: () => {
					subscriptions.editor += 1;
				},
			};
		},
		onInfo: (message) => infos.push(message),
		onWarn: (message) => warns.push(message),
		...(getSyncStatus === undefined ? {} : { getSyncStatus }),
		...extras,
	};
	return {
		controller: new StatusBarController(options),
		scheduler,
		item,
		pending,
		calls,
		infos,
		warns,
		subscriptions,
		setSettings: (patch: Partial<ExtensionSettings>) => {
			current = { ...current, ...patch };
		},
		setNow: (epoch: number) => {
			nowEpoch = epoch;
		},
		getNow: () => nowEpoch,
		setProject: (name: string | undefined) => {
			projectName = name;
		},
		triggerSettings: () => settingsListener?.(),
		triggerEditor: () => editorListener?.(),
	};
}

async function flush(): Promise<void> {
	await Promise.resolve();
	await Promise.resolve();
	await Promise.resolve();
}

suite('Status bar controller', () => {
	test('should add live session seconds on the one-second tick without another database read', async () => {
		let live = 0;
		const sc = scenario({}, undefined, undefined, { getLiveSeconds: () => live });
		sc.pending[0].resolve(summary({ today: 61 }));
		await flush();
		assert.strictEqual(sc.item.text, 'Today: 00:01:01');
		const liveTask = sc.scheduler.active().find((task) => task.delayMs === LIVE_TICK_INTERVAL_MS);
		assert.ok(liveTask);
		live = 30;
		sc.scheduler.run(liveTask);
		assert.strictEqual(sc.item.text, 'Today: 00:01:31');
		assert.strictEqual(sc.calls.length, 1);
		sc.controller.dispose();
	});

	test('should refresh other surfaces on the boundary and periodic timers', async () => {
		let refreshes = 0;
		const sc = scenario({}, undefined, undefined, {
			onSurfaceRefresh: () => {
				refreshes += 1;
			},
		});
		sc.pending[0].resolve(summary());
		await flush();
		const now = sc.getNow();
		const boundary = sc.scheduler.active().find((task) => task.delayMs === boundaryDelay('today', now));
		assert.ok(boundary);
		sc.setNow(now + boundaryDelay('today', now));
		sc.scheduler.run(boundary);
		assert.strictEqual(refreshes, 1);
		sc.pending[1].resolve(summary());
		await flush();
		const periodic = sc.scheduler.active().find((task) => task.delayMs === STATUS_REFRESH_INTERVAL_MS);
		assert.ok(periodic);
		sc.scheduler.run(periodic);
		assert.strictEqual(refreshes, 2);
		sc.controller.dispose();
	});

	test('should show loading state then render the current period summary', async () => {
		const sc = scenario();
		assert.strictEqual(sc.item.name, 'Code Time Tracker');
		assert.strictEqual(sc.item.command, 'code-time-tracker-vscode.statusBarMenu');
		assert.strictEqual(sc.item.text, STATUS_BAR_LOADING_TEXT);
		assert.strictEqual(sc.item.shown, 1);
		assert.deepStrictEqual(sc.calls, [{ owner: OWNER }]);

		sc.pending[0].resolve(summary({ today: 61 }));
		await flush();
		assert.strictEqual(sc.item.text, 'Today: 00:01:01');
		assert.ok(tooltipText(sc.item).includes('Code Time Tracker — Today · All projects'));
		assert.strictEqual(sc.item.backgroundColor, undefined);
		assert.ok(sc.scheduler.active().some((task) => task.delayMs === STATUS_REFRESH_INTERVAL_MS));
		sc.controller.dispose();
	});

	test('should refresh and re-arm the boundary timer when status bar settings change', async () => {
		const sc = scenario();
		sc.pending[0].resolve(summary({ today: 10 }));
		await flush();
		const boundaryBefore = sc.scheduler
			.active()
			.find((task) => task.delayMs !== STATUS_REFRESH_INTERVAL_MS);
		assert.ok(boundaryBefore !== undefined);
		assert.strictEqual(boundaryBefore.delayMs, boundaryDelay('today', sc.getNow()));

		sc.setSettings({ statusBarPeriod: 'thisWeek' as StatusBarPeriod });
		sc.triggerSettings();
		assert.strictEqual(boundaryBefore.cleared, true);
		const boundaryAfter = sc.scheduler
			.active()
			.find((task) => task.delayMs !== STATUS_REFRESH_INTERVAL_MS);
		assert.ok(boundaryAfter !== undefined);
		assert.strictEqual(boundaryAfter.delayMs, boundaryDelay('thisWeek', sc.getNow()));
		assert.strictEqual(sc.calls.length, 2);
		sc.pending[1].resolve(summary({ thisWeek: 123 * 3600 + 5 * 60 + 7 }));
		await flush();
		assert.strictEqual(sc.item.text, 'This Week: 123:05:07');
		sc.controller.dispose();
	});

	test('should debounce editor changes for current-project-only mode', async () => {
		const sc = scenario({ statusBarCurrentProjectOnly: true }, 'my-project');
		sc.pending[0].resolve(summary({ today: 60 }));
		await flush();
		assert.deepStrictEqual(sc.calls[0], { owner: OWNER, projectName: 'my-project' });
		assert.strictEqual(sc.item.text, 'Today: 00:01:00');

		sc.triggerEditor();
		sc.triggerEditor();
		const debounceTasks = sc.scheduler.active().filter((task) => task.delayMs === EDITOR_DEBOUNCE_MS);
		assert.strictEqual(debounceTasks.length, 1);
		sc.setProject('renamed-project');
		sc.scheduler.run(debounceTasks[0]);
		assert.strictEqual(sc.calls.length, 2);
		assert.deepStrictEqual(sc.calls[1], { owner: OWNER, projectName: 'renamed-project' });

		sc.setSettings({ statusBarCurrentProjectOnly: false });
		const before = sc.scheduler.active().length;
		sc.triggerEditor();
		assert.strictEqual(sc.scheduler.active().length, before);
		sc.pending[1].resolve(summary({ today: 60 }));
		await flush();
		sc.controller.dispose();
	});

	test('should show zero and a no-active-project tooltip when no file project is resolvable', async () => {
		const sc = scenario({ statusBarCurrentProjectOnly: true });
		sc.pending[0].resolve(summary({ today: 3600 }));
		await flush();
		assert.strictEqual(sc.item.text, 'Today: 00:00:00');
		assert.ok(tooltipText(sc.item).includes('Current project only — no active file project.'));
		assert.deepStrictEqual(sc.calls[0], { owner: OWNER });
		sc.controller.dispose();
	});

	test('should serialize refreshes and coalesce overlapping triggers into one rerun', async () => {
		const sc = scenario();
		const first = sc.controller.refresh();
		const second = sc.controller.refresh();
		assert.strictEqual(sc.calls.length, 1);
		sc.pending[0].resolve(summary({ today: 1 }));
		await flush();
		assert.strictEqual(sc.calls.length, 2);
		sc.pending[1].resolve(summary({ today: 2 }));
		assert.deepStrictEqual(await Promise.all([first, second]), [undefined, undefined]);
		await flush();
		assert.strictEqual(sc.calls.length, 2);
		assert.strictEqual(sc.item.text, 'Today: 00:00:02');
		sc.controller.dispose();
	});

	test('should discard an in-flight result superseded by a setting change', async () => {
		const sc = scenario();
		sc.setSettings({ statusBarPeriod: 'thisWeek' });
		sc.triggerSettings();
		assert.strictEqual(sc.calls.length, 1);
		sc.pending[0].resolve(summary({ today: 61 }));
		await flush();
		assert.strictEqual(sc.calls.length, 2);
		assert.strictEqual(sc.item.text, STATUS_BAR_LOADING_TEXT);
		sc.pending[1].resolve(summary({ thisWeek: 120 }));
		await flush();
		assert.strictEqual(sc.item.text, 'This Week: 00:02:00');
		sc.controller.dispose();
	});

	test('should resolve an initiating refresh with the applied rerun failure', async () => {
		const sc = scenario();
		sc.pending[0].resolve(summary({ today: 1 }));
		await flush();
		const initiating = sc.controller.refresh();
		sc.setSettings({ statusBarPeriod: 'thisWeek' });
		sc.triggerSettings();
		assert.strictEqual(sc.calls.length, 2);
		sc.pending[1].resolve(summary({ today: 2 }));
		await flush();
		assert.strictEqual(sc.calls.length, 3);
		sc.pending[2].reject(
			new AppError({
				code: 'DATABASE_ERROR',
				message: 'cannot open /tmp/private/coding_data.db secret=leaked-token',
			}),
		);
		assert.deepStrictEqual(await initiating, {
			code: 'DATABASE_ERROR',
			message: 'The shared database could not be read.',
		});
		assert.strictEqual(sc.item.text, 'Code Time Tracker: unavailable');
		sc.controller.dispose();
	});

	test('should enter the unavailable state once, throttle warning logs and recover', async () => {
		const sc = scenario();
		sc.pending[0].reject(
			new AppError({
				code: 'DATABASE_ERROR',
				message: 'cannot open /tmp/private/coding_data.db secret=leaked-token',
			}),
		);
		await flush();
		assert.strictEqual(sc.item.text, 'Code Time Tracker: unavailable');
		const background = sc.item.backgroundColor;
		assert.ok(background instanceof vscode.ThemeColor);
		assert.strictEqual(background.id, 'statusBarItem.warningBackground');
		const tooltip = tooltipText(sc.item);
		assert.ok(tooltip.includes('The shared database could not be read.'));
		assert.ok(!tooltip.includes('/tmp/private'));
		assert.ok(!tooltip.includes('leaked-token'));
		assert.deepStrictEqual(sc.warns, ['Local statistics are unavailable (DATABASE_ERROR).']);
		assert.deepStrictEqual(sc.infos, []);

		const periodic = sc.scheduler
			.active()
			.find((task) => task.delayMs === STATUS_REFRESH_INTERVAL_MS);
		assert.ok(periodic !== undefined);
		sc.scheduler.run(periodic);
		sc.pending[1].reject(new AppError({ code: 'DATABASE_ERROR', message: 'again' }));
		await flush();
		assert.strictEqual(sc.warns.length, 1);

		const third = sc.controller.refresh();
		sc.pending[2].resolve(summary({ today: 42 }));
		assert.strictEqual(await third, undefined);
		await flush();
		assert.strictEqual(sc.item.text, 'Today: 00:00:42');
		assert.strictEqual(sc.item.backgroundColor, undefined);
		assert.deepStrictEqual(sc.infos, ['Local statistics are available.']);
		sc.controller.dispose();
	});

	test('should chunk long boundary delays without refreshing until the boundary is reached', async () => {
		const scheduler = new FakeScheduler();
		const item = new FakeItem();
		let now = new Date(2025, 1, 15, 12, 0, 0).getTime();
		const calls: { owner: OwnerScope; projectName?: string }[] = [];
		const pending: PendingSummary[] = [];
		const controller = new StatusBarController({
			provider: {
				summary: (owner, projectName) => {
					calls.push(projectName === undefined ? { owner } : { owner, projectName });
					return new Promise<SummaryStats>((resolve, reject) => pending.push({ resolve, reject }));
				},
			},
			owner: () => OWNER,
			getSettings: () => ({ ...DEFAULT_SETTINGS, statusBarPeriod: 'thisYear' }),
			getProjectName: () => undefined,
			createItem: () => item,
			scheduler,
			nowEpoch: () => now,
			subscribeSettings: () => ({ dispose: () => undefined }),
			subscribeActiveEditor: () => ({ dispose: () => undefined }),
		});
		pending[0].resolve(summary({ thisYear: 10 }));
		await flush();
		const boundaryTask = scheduler
			.active()
			.find((task) => task.delayMs !== STATUS_REFRESH_INTERVAL_MS);
		assert.ok(boundaryTask !== undefined);
		assert.strictEqual(boundaryTask.delayMs, MAX_TIMER_DELAY_MS);
		const callsBefore = calls.length;
		now += 1_000;
		scheduler.run(boundaryTask);
		assert.strictEqual(calls.length, callsBefore);
		const rearmed = scheduler
			.active()
			.find((task) => task.delayMs !== STATUS_REFRESH_INTERVAL_MS);
		assert.ok(rearmed !== undefined);
		assert.strictEqual(rearmed.delayMs, MAX_TIMER_DELAY_MS);

		const boundary = nextBoundaryEpochMs('thisYear', now);
		assert.ok(boundary !== undefined);
		now = boundary + 1_000;
		scheduler.run(rearmed);
		assert.strictEqual(calls.length, callsBefore + 1);
		assert.ok(scheduler.active().some((task) => task.delayMs !== STATUS_REFRESH_INTERVAL_MS));
		pending[pending.length - 1].resolve(summary({ thisYear: 20 }));
		await flush();
		controller.dispose();
	});

	test('should re-arm without refreshing when the boundary timer fires early', async () => {
		const sc = scenario();
		sc.pending[0].resolve(summary({ today: 5 }));
		await flush();
		const boundaryTask = sc.scheduler
			.active()
			.find((task) => task.delayMs !== STATUS_REFRESH_INTERVAL_MS);
		assert.ok(boundaryTask !== undefined);
		const boundary = nextBoundaryEpochMs('today', sc.getNow());
		assert.ok(boundary !== undefined);
		const callsBefore = sc.calls.length;
		sc.setNow(boundary - 500);
		sc.scheduler.run(boundaryTask);
		assert.strictEqual(sc.calls.length, callsBefore);
		const rearmed = sc.scheduler
			.active()
			.find((task) => task.delayMs !== STATUS_REFRESH_INTERVAL_MS);
		assert.ok(rearmed !== undefined);
		assert.strictEqual(rearmed.delayMs, 500);

		sc.setNow(boundary + 1);
		sc.scheduler.run(rearmed);
		assert.strictEqual(sc.calls.length, callsBefore + 1);
		const nextTask = sc.scheduler
			.active()
			.find((task) => task.delayMs !== STATUS_REFRESH_INTERVAL_MS);
		assert.ok(nextTask !== undefined);
		assert.strictEqual(nextTask.delayMs, boundaryDelay('today', boundary + 1));
		sc.pending[1].resolve(summary({ today: 5 }));
		await flush();
		sc.controller.dispose();
	});

	test('should start sync status in parallel with the summary and render its tooltip line', async () => {
		let resolveSync: ((value: SyncStatusSummary | undefined) => void) | undefined;
		let syncCalls = 0;
		const sc = scenario({}, undefined, () => {
			syncCalls += 1;
			return new Promise<SyncStatusSummary | undefined>((resolve) => {
				resolveSync = resolve;
			});
		});
		assert.strictEqual(syncCalls, 1);
		sc.pending[0].resolve(summary({ today: 61 }));
		await flush();
		assert.strictEqual(sc.item.text, STATUS_BAR_LOADING_TEXT);
		resolveSync?.({
			kind: 'ok',
			tooltipLine: 'Sync: up to date',
			statusLine: 'Sync status: up to date.',
			deviceState: 'registered',
		});
		await flush();
		await flush();
		assert.strictEqual(sc.item.text, 'Today: 00:01:01');
		const tip = tooltipText(sc.item);
		assert.ok(tip.includes('\nSync: up to date'));
		assert.ok(!tip.includes('Sync status: up to date.'));
		sc.controller.dispose();
	});

	test('should ignore a rejecting or undefined sync status provider', async () => {
		const rejecting = scenario({}, undefined, async () => {
			throw new AppError({ code: 'DATABASE_ERROR', message: 'sync status failed' });
		});
		rejecting.pending[0].resolve(summary({ today: 7 }));
		await flush();
		await flush();
		assert.strictEqual(rejecting.item.text, 'Today: 00:00:07');
		assert.strictEqual(rejecting.item.backgroundColor, undefined);
		assert.ok(!tooltipText(rejecting.item).includes('Sync:'));
		assert.deepStrictEqual(rejecting.warns, []);
		assert.deepStrictEqual(rejecting.infos, []);
		rejecting.controller.dispose();

		const missing = scenario({}, undefined, async () => undefined);
		missing.pending[0].resolve(summary({ today: 8 }));
		await flush();
		await flush();
		assert.strictEqual(missing.item.text, 'Today: 00:00:08');
		assert.ok(!tooltipText(missing.item).includes('Sync:'));
		missing.controller.dispose();
	});

	test('should ignore a sync status provider that throws synchronously', async () => {
		const sc = scenario({}, undefined, () => {
			throw new Error('synchronous sync failure');
		});
		sc.pending[0].resolve(summary({ today: 9 }));
		await flush();
		await flush();
		assert.strictEqual(sc.item.text, 'Today: 00:00:09');
		assert.strictEqual(sc.item.backgroundColor, undefined);
		assert.ok(!tooltipText(sc.item).includes('Sync:'));
		assert.deepStrictEqual(sc.warns, []);
		sc.controller.dispose();
	});

	test('should omit the sync line from the unavailable state', async () => {
		const sc = scenario({}, undefined, async () => ({
			kind: 'ok',
			tooltipLine: 'Sync: up to date',
			statusLine: 'Sync status: up to date.',
			deviceState: 'registered',
		}));
		sc.pending[0].reject(
			new AppError({ code: 'DATABASE_ERROR', message: 'cannot read /tmp/private/coding_data.db' }),
		);
		await flush();
		await flush();
		assert.strictEqual(sc.item.text, 'Code Time Tracker: unavailable');
		assert.ok(!tooltipText(sc.item).includes('Sync: up to date'));
		sc.controller.dispose();
	});

	test('should discard a sync status result that arrives after disposal', async () => {
		let resolveSync: ((value: SyncStatusSummary | undefined) => void) | undefined;
		const sc = scenario({}, undefined, () => {
			return new Promise<SyncStatusSummary | undefined>((resolve) => {
				resolveSync = resolve;
			});
		});
		sc.pending[0].resolve(summary({ today: 5 }));
		await flush();
		sc.controller.dispose();
		resolveSync?.({
			kind: 'ok',
			tooltipLine: 'Sync: up to date',
			statusLine: 'Sync status: up to date.',
			deviceState: 'registered',
		});
		await flush();
		assert.strictEqual(sc.item.text, STATUS_BAR_LOADING_TEXT);
	});

	test('should discard a sync status result superseded by a newer refresh', async () => {
		const resolvers: Array<(value: SyncStatusSummary | undefined) => void> = [];
		const sc = scenario({}, undefined, () => {
			return new Promise<SyncStatusSummary | undefined>((resolve) => {
				resolvers.push(resolve);
			});
		});
		sc.pending[0].resolve(summary({ today: 5 }));
		await flush();
		sc.setSettings({ statusBarPeriod: 'thisWeek' });
		sc.triggerSettings();
		assert.strictEqual(sc.calls.length, 1);
		resolvers[0]({
			kind: 'ok',
			tooltipLine: 'Sync: stale',
			statusLine: 'Sync status: up to date.',
			deviceState: 'registered',
		});
		await flush();
		await flush();
		assert.strictEqual(sc.calls.length, 2);
		sc.pending[1].resolve(summary({ thisWeek: 120 }));
		await flush();
		resolvers[1]({
			kind: 'ok',
			tooltipLine: 'Sync: fresh',
			statusLine: 'Sync status: up to date.',
			deviceState: 'registered',
		});
		await flush();
		await flush();
		assert.strictEqual(sc.item.text, 'This Week: 00:02:00');
		const tip = tooltipText(sc.item);
		assert.ok(tip.includes('\nSync: fresh'));
		assert.ok(!tip.includes('Sync: stale'));
		sc.controller.dispose();
	});

	test('should clear timers, subscriptions and item on dispose and ignore late results', async () => {
		const sc = scenario();
		assert.ok(sc.scheduler.active().length >= 2);
		sc.controller.dispose();
		assert.strictEqual(sc.scheduler.active().length, 0);
		assert.deepStrictEqual(sc.subscriptions, { settings: 1, editor: 1 });
		assert.strictEqual(sc.item.disposed, 1);
		const callsBefore = sc.calls.length;
		sc.pending[0].resolve(summary({ today: 99 }));
		await flush();
		assert.strictEqual(sc.calls.length, callsBefore);
		assert.strictEqual(sc.item.text, STATUS_BAR_LOADING_TEXT);
		assert.strictEqual(await sc.controller.refresh(), undefined);
		sc.controller.dispose();
		assert.strictEqual(sc.item.disposed, 1);
	});
});

