import * as assert from 'assert';
import { AppError, type AppErrorCode } from '../common/errors';
import type { SyncRunResult } from '../sync/coordinator';
import {
	createSyncScheduler,
	isTerminalSyncError,
	type SyncSchedulerSettings,
	type SyncSchedulerTimers,
} from '../sync/scheduler';

const MINUTE = 60_000;

interface FakeHandle {
	readonly delayMs: number;
	readonly callback: () => void;
	cleared: boolean;
	fired: boolean;
	unrefCalled: boolean;
	unref(): void;
}

function createFakeTimers(): {
	readonly timers: SyncSchedulerTimers;
	readonly handles: FakeHandle[];
	active(): FakeHandle[];
	fire(handle: FakeHandle): void;
} {
	const handles: FakeHandle[] = [];
	const timers: SyncSchedulerTimers = {
		setTimeout(callback, ms) {
			const handle: FakeHandle = {
				delayMs: ms,
				callback,
				cleared: false,
				fired: false,
				unrefCalled: false,
				unref() {
					this.unrefCalled = true;
				},
			};
			handles.push(handle);
			return handle;
		},
		clearTimeout(handle) {
			const entry = handle as FakeHandle | undefined;
			if (entry !== undefined) {
				entry.cleared = true;
			}
		},
	};
	return {
		timers,
		handles,
		active: () => handles.filter((handle) => !handle.cleared && !handle.fired),
		fire(handle) {
			if (handle.cleared) {
				handle.callback();
				return;
			}
			handle.fired = true;
			handle.callback();
		},
	};
}

async function settle(): Promise<void> {
	await new Promise<void>((resolve) => setImmediate(resolve));
	await new Promise<void>((resolve) => setImmediate(resolve));
}

function failed(code: AppErrorCode, retryAfterMs?: number, traceId?: string): SyncRunResult {
	return {
		outcome: 'failed',
		error: new AppError({
			code,
			message: 'synthetic failure',
			...(retryAfterMs === undefined ? {} : { retryAfterMs }),
			...(traceId === undefined ? {} : { traceId }),
		}),
	};
}

function makeScheduler(
	settings: SyncSchedulerSettings,
	results: SyncRunResult[] | (() => Promise<SyncRunResult>),
) {
	const fake = createFakeTimers();
	let calls = 0;
	let currentSettings = settings;
	const queue = Array.isArray(results) ? [...results] : undefined;
	const syncOnce = async (): Promise<SyncRunResult> => {
		calls += 1;
		if (queue !== undefined) {
			return queue.shift() ?? { outcome: 'completed' };
		}
		return await (results as () => Promise<SyncRunResult>)();
	};
	const logs = {
		debugs: [] as string[],
		infos: [] as string[],
		warns: [] as Array<{ message: string; detail?: unknown }>,
	};
	const scheduler = createSyncScheduler({
		getSettings: () => currentSettings,
		syncOnce,
		timers: fake.timers,
		logger: {
			debug: (message) => {
				logs.debugs.push(message);
			},
			info: (message) => {
				logs.infos.push(message);
			},
			warn: (message, detail) => {
				logs.warns.push(detail === undefined ? { message } : { message, detail });
			},
		},
	});
	return {
		scheduler,
		fake,
		logs,
		get calls() {
			return calls;
		},
		setSettings(next: SyncSchedulerSettings) {
			currentSettings = next;
		},
	};
}

suite('Sync scheduler', () => {
	test('should not arm when disabled or interval is zero', () => {
		const disabled = makeScheduler({ syncEnabled: false, syncIntervalMinutes: 5 }, []);
		disabled.scheduler.start();
		disabled.scheduler.reschedule();
		assert.strictEqual(disabled.fake.handles.length, 0);

		const zero = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 0 }, []);
		zero.scheduler.start();
		assert.strictEqual(zero.fake.handles.length, 0);
	});

	test('should run on the configured cadence and unref timers when available', async () => {
		const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			{ outcome: 'completed' },
			{ outcome: 'completed' },
		]);
		harness.scheduler.start();
		assert.strictEqual(harness.fake.active().length, 1);
		const first = harness.fake.active()[0];
		assert.strictEqual(first.delayMs, 5 * MINUTE);
		assert.strictEqual(first.unrefCalled, true);

		harness.fake.fire(first);
		await settle();
		assert.strictEqual(harness.calls, 1);
		assert.strictEqual(first.cleared, false);
		assert.strictEqual(harness.fake.active().length, 1);
		const second = harness.fake.active()[0];
		assert.notStrictEqual(second, first);
		assert.strictEqual(second.delayMs, 5 * MINUTE);
		assert.strictEqual(second.unrefCalled, true);
	});

	test('should honor retryAfterMs clamped between base and cap', async () => {
		const base = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			failed('SYNC_RATE_LIMITED', 20 * MINUTE),
		]);
		base.scheduler.start();
		base.fake.fire(base.fake.active()[0]);
		await settle();
		assert.strictEqual(base.fake.active()[0].delayMs, 20 * MINUTE);

		const below = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			failed('SYNC_RATE_LIMITED', 1 * MINUTE),
		]);
		below.scheduler.start();
		below.fake.fire(below.fake.active()[0]);
		await settle();
		assert.strictEqual(below.fake.active()[0].delayMs, 5 * MINUTE);

		const above = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			failed('SYNC_RATE_LIMITED', 3 * 60 * MINUTE),
		]);
		above.scheduler.start();
		above.fake.fire(above.fake.active()[0]);
		await settle();
		assert.strictEqual(above.fake.active()[0].delayMs, 60 * MINUTE);

		const longInterval = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 90 }, [
			failed('SYNC_RATE_LIMITED', 60 * MINUTE),
		]);
		longInterval.scheduler.start();
		longInterval.fake.fire(longInterval.fake.active()[0]);
		await settle();
		assert.strictEqual(longInterval.fake.active()[0].delayMs, 90 * MINUTE);
	});

	test('should apply exponential backoff with a 60 minute cap', async () => {
		const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			failed('SYNC_NETWORK'),
			failed('SYNC_NETWORK'),
			failed('SYNC_NETWORK'),
			failed('SYNC_NETWORK'),
			failed('SYNC_NETWORK'),
			failed('SYNC_NETWORK'),
		]);
		harness.scheduler.start();
		for (const expectedMinutes of [5, 10, 20, 40, 60, 60]) {
			const active = harness.fake.active();
			assert.strictEqual(active.length, 1);
			harness.fake.fire(active[0]);
			await settle();
			assert.strictEqual(harness.fake.active()[0].delayMs, expectedMinutes * MINUTE);
		}
	});

	test('should stop on every terminal code and continue on retryable codes', async () => {
		const terminalCodes: AppErrorCode[] = [
			'SYNC_REQUEST_REJECTED',
			'SYNC_AUTH_FAILED',
			'SYNC_DEVICE_CONFLICT',
			'SYNC_DEVICE_REVOKED',
			'SYNC_NOT_BOUND',
			'SYNC_INVALID_KEY',
			'SYNC_PROXY_UNSUPPORTED',
			'SYNC_RECOVERY_REQUIRED',
			'SYNC_NOT_CONFIGURED',
		];
		const retryableCodes: AppErrorCode[] = [
			'SYNC_NETWORK',
			'SYNC_SERVER',
			'SYNC_RATE_LIMITED',
			'CONFIG_INVALID',
			'UNKNOWN',
		];
		for (const code of terminalCodes) {
			assert.strictEqual(
				isTerminalSyncError(new AppError({ code, message: 'x' })),
				true,
				code,
			);
			const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [failed(code)]);
			harness.scheduler.start();
			harness.fake.fire(harness.fake.active()[0]);
			await settle();
			assert.strictEqual(harness.fake.active().length, 0, code);
		}
		for (const code of retryableCodes) {
			assert.strictEqual(
				isTerminalSyncError(new AppError({ code, message: 'x' })),
				false,
				code,
			);
			const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [failed(code)]);
			harness.scheduler.start();
			harness.fake.fire(harness.fake.active()[0]);
			await settle();
			assert.strictEqual(harness.fake.active().length, 1, code);
		}
	});

	test('should reset failures after success and allow manual reset from terminal stop', async () => {
		const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			failed('SYNC_NETWORK'),
			failed('SYNC_NETWORK'),
			{ outcome: 'completed' },
			failed('SYNC_NETWORK'),
		]);
		harness.scheduler.start();
		harness.fake.fire(harness.fake.active()[0]);
		await settle();
		assert.strictEqual(harness.fake.active()[0].delayMs, 5 * MINUTE);
		harness.fake.fire(harness.fake.active()[0]);
		await settle();
		assert.strictEqual(harness.fake.active()[0].delayMs, 10 * MINUTE);
		harness.fake.fire(harness.fake.active()[0]);
		await settle();
		assert.strictEqual(harness.fake.active()[0].delayMs, 5 * MINUTE);
		harness.fake.fire(harness.fake.active()[0]);
		await settle();
		assert.strictEqual(harness.fake.active()[0].delayMs, 5 * MINUTE);

		const manual = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			failed('SYNC_AUTH_FAILED'),
			{ outcome: 'completed' },
		]);
		manual.scheduler.start();
		manual.fake.fire(manual.fake.active()[0]);
		await settle();
		assert.strictEqual(manual.fake.active().length, 0);
		const result = await manual.scheduler.triggerNow('manual');
		assert.deepStrictEqual(result, { outcome: 'completed' });
		assert.strictEqual(manual.fake.active().length, 1);
		assert.strictEqual(manual.fake.active()[0].delayMs, 5 * MINUTE);
	});

	test('should let non-manual triggers reset counters without arming a second timer', async () => {
		const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			failed('SYNC_NETWORK'),
			failed('SYNC_NETWORK'),
			{ outcome: 'completed' },
			failed('SYNC_NETWORK'),
		]);
		harness.scheduler.start();
		harness.fake.fire(harness.fake.active()[0]);
		await settle();
		harness.fake.fire(harness.fake.active()[0]);
		await settle();
		assert.strictEqual(harness.fake.active().length, 1);
		assert.strictEqual(harness.fake.active()[0].delayMs, 10 * MINUTE);
		const bindResult = await harness.scheduler.triggerNow('bind');
		assert.deepStrictEqual(bindResult, { outcome: 'completed' });
		assert.strictEqual(harness.fake.active().length, 1);
		assert.strictEqual(harness.fake.active()[0].delayMs, 10 * MINUTE);
		harness.fake.fire(harness.fake.active()[0]);
		await settle();
		assert.strictEqual(harness.fake.active()[0].delayMs, 5 * MINUTE);
	});

	test('should re-arm for busy skips and not re-arm for disabled or unbound skips', async () => {
		const busy = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			{ outcome: 'skipped', reason: 'busy' },
		]);
		busy.scheduler.start();
		busy.fake.fire(busy.fake.active()[0]);
		await settle();
		assert.strictEqual(busy.fake.active().length, 1);
		assert.strictEqual(busy.fake.active()[0].delayMs, 5 * MINUTE);

		for (const reason of ['disabled', 'unbound'] as const) {
			const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
				{ outcome: 'skipped', reason },
			]);
			harness.scheduler.start();
			harness.fake.fire(harness.fake.active()[0]);
			await settle();
			assert.strictEqual(harness.fake.active().length, 0, reason);
		}
	});

	test('should invalidate in-flight timer runs on reschedule and reset terminal state', async () => {
		let resolveFirst!: (result: SyncRunResult) => void;
		const pending = new Promise<SyncRunResult>((resolve) => {
			resolveFirst = resolve;
		});
		const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, () => pending);
		harness.scheduler.start();
		const first = harness.fake.active()[0];
		harness.fake.fire(first);
		assert.strictEqual(harness.calls, 1);

		harness.scheduler.reschedule();
		const replacement = harness.fake.active();
		assert.strictEqual(replacement.length, 1);
		assert.notStrictEqual(replacement[0], first);
		assert.strictEqual(replacement[0].delayMs, 5 * MINUTE);

		resolveFirst(failed('SYNC_AUTH_FAILED'));
		await settle();
		assert.strictEqual(harness.fake.active().length, 1);
		assert.strictEqual(harness.fake.active()[0], replacement[0]);
	});

	test('should dispose timers and reject triggerNow after disposal without calling syncOnce', async () => {
		const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			{ outcome: 'completed' },
		]);
		harness.scheduler.start();
		assert.strictEqual(harness.fake.active().length, 1);
		harness.scheduler.dispose();
		assert.strictEqual(harness.fake.active().length, 0);
		const result = await harness.scheduler.triggerNow('manual');
		assert.deepStrictEqual(result, { outcome: 'skipped', reason: 'disposed' });
		assert.strictEqual(harness.calls, 0);
		harness.scheduler.reschedule();
		assert.strictEqual(harness.fake.active().length, 0);
	});

	test('should log skipped timer rounds with their reason', async () => {
		for (const reason of ['busy', 'disabled', 'unbound'] as const) {
			const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
				{ outcome: 'skipped', reason },
			]);
			harness.scheduler.start();
			harness.fake.fire(harness.fake.active()[0]);
			await settle();
			assert.deepStrictEqual(harness.logs.debugs, [`Sync round skipped (reason=${reason}).`], reason);
			assert.deepStrictEqual(harness.logs.infos, []);
			assert.deepStrictEqual(harness.logs.warns, []);
		}
	});

	test('should log retry scheduling after non-terminal failures', async () => {
		const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			failed('SYNC_NETWORK'),
			failed('SYNC_NETWORK'),
		]);
		harness.scheduler.start();
		harness.fake.fire(harness.fake.active()[0]);
		await settle();
		assert.deepStrictEqual(harness.logs.debugs, ['Sync retry scheduled (delayMs=300000).']);
		assert.deepStrictEqual(harness.logs.warns, []);
		harness.fake.fire(harness.fake.active()[0]);
		await settle();
		assert.deepStrictEqual(harness.logs.debugs, [
			'Sync retry scheduled (delayMs=300000).',
			'Sync retry scheduled (delayMs=600000).',
		]);
	});

	test('should log retry scheduling and arm a timer after an unarmed manual failure', async () => {
		const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			failed('SYNC_NETWORK'),
		]);
		const result = await harness.scheduler.triggerNow('manual');
		assert.strictEqual(result.outcome, 'failed');
		assert.deepStrictEqual(harness.logs.debugs, ['Sync retry scheduled (delayMs=300000).']);
		assert.deepStrictEqual(harness.logs.warns, []);
		assert.strictEqual(harness.fake.active().length, 1);
		assert.strictEqual(harness.fake.active()[0].delayMs, 300000);
	});

	test('should log a terminal stop with a safe error tag and no retry', async () => {
		const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			failed('SYNC_AUTH_FAILED', undefined, 'trace-terminal-1'),
		]);
		harness.scheduler.start();
		harness.fake.fire(harness.fake.active()[0]);
		await settle();
		assert.strictEqual(harness.fake.active().length, 0);
		assert.deepStrictEqual(harness.logs.debugs, []);
		assert.deepStrictEqual(harness.logs.warns, [
			{ message: 'Sync stopped after a terminal error.', detail: 'SYNC_AUTH_FAILED traceId=trace-terminal-1' },
		]);
	});

	test('should log disposal and disposed manual skips', async () => {
		const harness = makeScheduler({ syncEnabled: true, syncIntervalMinutes: 5 }, [
			{ outcome: 'completed' },
		]);
		harness.scheduler.start();
		harness.scheduler.dispose();
		harness.scheduler.dispose();
		const result = await harness.scheduler.triggerNow('manual');
		assert.deepStrictEqual(result, { outcome: 'skipped', reason: 'disposed' });
		assert.strictEqual(harness.calls, 0);
		assert.deepStrictEqual(harness.logs.debugs, [
			'Sync scheduler disposed.',
			'Sync round skipped (reason=disposed).',
		]);
		assert.deepStrictEqual(harness.logs.warns, []);
	});

	test('should accept timer handles without unref', async () => {
		let callback: (() => void) | undefined;
		let calls = 0;
		const scheduler = createSyncScheduler({
			getSettings: () => ({ syncEnabled: true, syncIntervalMinutes: 1 }),
			syncOnce: async () => {
				calls += 1;
				return { outcome: 'completed' };
			},
			timers: {
				setTimeout: (cb) => {
					callback = cb;
					return 42;
				},
				clearTimeout: () => undefined,
			},
		});
		scheduler.start();
		callback?.();
		await settle();
		assert.strictEqual(calls, 1);
	});
});
