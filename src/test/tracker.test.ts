import * as assert from 'assert';
import { AppError } from '../common/errors';
import type { OwnerScope, SessionCheckpointInput } from '../storage/models';
import { SessionTracker } from '../tracking/tracker';

const UNBOUND: OwnerScope = { kind: 'unbound' };

interface TrackerHarness {
	readonly tracker: SessionTracker;
	readonly inputs: SessionCheckpointInput[];
	readonly warnings: string[];
	readonly uuids: string[];
}

function harness(options: {
	readonly now: () => number;
	readonly idleThresholdMs?: number | (() => number);
	readonly checkpointIntervalMs?: number;
	readonly failWith?: () => AppError | undefined;
}): TrackerHarness {
	const inputs: SessionCheckpointInput[] = [];
	const warnings: string[] = [];
	const uuids: string[] = [];
	let counter = 0;
	const tracker = new SessionTracker({
		nextUuid: () => {
			counter += 1;
			const uuid = `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
			uuids.push(uuid);
			return uuid;
		},
		persist: async (input) => {
			const failure = options.failWith?.();
			if (failure) {
				throw failure;
			}
			inputs.push(input);
		},
		ownerProvider: () => UNBOUND,
		idleThresholdMs: options.idleThresholdMs ?? 60_000,
		checkpointIntervalMs: options.checkpointIntervalMs ?? 30_000,
		platform: 'macOS',
		ideName: 'VSCode',
		ideVersion: '1.151.0',
		logger: {
			debug: () => undefined,
			warn: (message: string) => warnings.push(message),
		},
	});
	return { tracker, inputs, warnings, uuids };
}

const TYPESCRIPT = { projectKey: 'file:///work/repo', projectName: 'repo', language: 'typescript' };
const JAVA = { projectKey: 'file:///work/repo', projectName: 'repo', language: 'java' };
const OTHER_PROJECT = { projectKey: 'file:///work/other', projectName: 'other', language: 'typescript' };

suite('Session tracker state machine', () => {
	test('should start a session on the first activity without writing a row', async () => {
		let now = 1_000_000;
		const { tracker, inputs } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		assert.strictEqual(inputs.length, 0);
		assert.strictEqual(tracker.hasActiveSession(), true);
	});

	test('should extend the active session for the same project and language', async () => {
		let now = 1_000_000;
		const { tracker, inputs } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 5_000;
		await tracker.recordActivity(TYPESCRIPT, now);
		await tracker.flush(now);
		assert.strictEqual(inputs.length, 1);
		assert.strictEqual(inputs[0].startTimeMs, 1_000_000);
		assert.strictEqual(inputs[0].endTimeMs, 1_005_000);
		assert.strictEqual(inputs[0].language, 'typescript');
		assert.strictEqual(inputs[0].projectName, 'repo');
		assert.strictEqual(inputs[0].ideName, 'VSCode');
		assert.strictEqual(inputs[0].platform, 'macOS');
	});

	test('should split the session when the language changes', async () => {
		let now = 1_000_000;
		const { tracker, inputs } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 4_000;
		await tracker.recordActivity(JAVA, now);
		now += 3_000;
		await tracker.recordActivity(JAVA, now);
		await tracker.flush(now);
		assert.strictEqual(inputs.length, 2);
		assert.strictEqual(inputs[0].language, 'typescript');
		assert.strictEqual(inputs[0].endTimeMs, 1_004_000);
		assert.strictEqual(inputs[1].language, 'java');
		assert.strictEqual(inputs[1].startTimeMs, 1_004_000);
		assert.strictEqual(inputs[1].endTimeMs, 1_007_000);
	});

	test('should split the session when the project changes', async () => {
		let now = 1_000_000;
		const { tracker, inputs } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 3_000;
		await tracker.recordActivity(OTHER_PROJECT, now);
		now += 2_000;
		await tracker.recordActivity(OTHER_PROJECT, now);
		await tracker.flush(now);
		assert.strictEqual(inputs.length, 2);
		assert.strictEqual(inputs[0].projectName, 'repo');
		assert.strictEqual(inputs[1].projectName, 'other');
		assert.strictEqual(inputs[1].startTimeMs, 1_003_000);
	});

	test('should never count the idle gap when activity resumes after the threshold', async () => {
		let now = 1_000_000;
		const { tracker, inputs } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 600_000;
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 5_000;
		await tracker.recordActivity(TYPESCRIPT, now);
		await tracker.flush(now);
		assert.strictEqual(inputs.length, 2);
		assert.strictEqual(inputs[0].endTimeMs, 1_000_000 + 60_000);
		assert.strictEqual(inputs[1].startTimeMs, 1_600_000);
	});

	test('should apply a changed idle threshold to the next idle check', async () => {
		let now = 1_000_000;
		let threshold = 30_000;
		const { tracker, inputs } = harness({
			now: () => now,
			idleThresholdMs: () => threshold,
		});
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 40_000;
		await tracker.tickIdle(now);
		assert.strictEqual(inputs.length, 1);
		assert.strictEqual(inputs[0].endTimeMs, 1_000_000 + 30_000);
	});

	test('should finalize an idle session at the last activity plus the threshold', async () => {
		let now = 1_000_000;
		const { tracker, inputs } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 90_000;
		await tracker.tickIdle(now);
		assert.strictEqual(inputs.length, 1);
		assert.strictEqual(inputs[0].endTimeMs, 1_000_000 + 60_000);
		assert.strictEqual(tracker.hasActiveSession(), false);
	});

	test('should finalize the session when the window loses focus', async () => {
		let now = 1_000_000;
		const { tracker, inputs } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		await tracker.handleWindowBlur(now);
		assert.strictEqual(inputs.length, 1);
		assert.strictEqual(inputs[0].endTimeMs, 1_002_000);
		assert.strictEqual(tracker.hasActiveSession(), false);
	});

	test('should finalize the session on flush without crediting the idle time', async () => {
		let now = 1_000_000;
		const { tracker, inputs } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 500_000;
		await tracker.flush(now);
		assert.strictEqual(inputs.length, 1);
		assert.strictEqual(inputs[0].endTimeMs, 1_000_000 + 60_000);
		assert.strictEqual(tracker.hasActiveSession(), false);
	});

	test('should drop a session that starts and ends inside the same second', async () => {
		let now = 1_000_000;
		const { tracker, inputs, warnings } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		await tracker.recordActivity(TYPESCRIPT, now + 300);
		await tracker.flush(now + 300);
		assert.strictEqual(inputs.length, 0);
		assert.strictEqual(tracker.hasActiveSession(), false);
		assert.deepStrictEqual(warnings, []);
	});

	test('should checkpoint the same session identity after the checkpoint interval', async () => {
		let now = 1_000_000;
		const { tracker, inputs, uuids } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 31_000;
		await tracker.tickIdle(now);
		assert.strictEqual(inputs.length, 1);
		assert.strictEqual(inputs[0].sessionUuid, uuids[0]);
		assert.strictEqual(inputs[0].endTimeMs, 1_002_000);
		now += 1_000;
		await tracker.flush(now);
		assert.strictEqual(inputs.length, 2);
		assert.strictEqual(inputs[1].sessionUuid, uuids[0]);
	});

	test('should not checkpoint before the checkpoint interval elapses', async () => {
		let now = 1_000_000;
		const { tracker, inputs } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 10_000;
		await tracker.tickIdle(now);
		assert.strictEqual(inputs.length, 0);
	});

	test('should retry a transiently failed checkpoint on the next tick', async () => {
		let now = 1_000_000;
		let failing = true;
		const { tracker, inputs } = harness({
			now: () => now,
			failWith: () =>
				failing ? new AppError({ code: 'DATABASE_LOCKED', message: 'Shared database stayed locked.' }) : undefined,
		});
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 31_000;
		await tracker.tickIdle(now);
		assert.strictEqual(inputs.length, 0);
		failing = false;
		await tracker.tickIdle(now + 1_000);
		assert.strictEqual(inputs.length, 1);
		assert.strictEqual(inputs[0].endTimeMs, 1_002_000);
	});

	test('should drop the session after a permanent storage conflict', async () => {
		let now = 1_000_000;
		const { tracker, inputs, warnings } = harness({
			now: () => now,
			failWith: () => new AppError({ code: 'SESSION_CONFLICT', message: 'Session belongs to another account.' }),
		});
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		await tracker.flush(now);
		assert.strictEqual(inputs.length, 0);
		assert.strictEqual(tracker.pendingWriteCount(), 0);
		assert.strictEqual(tracker.hasActiveSession(), false);
		assert.strictEqual(warnings.length, 1);
	});

	test('should keep later sessions when an earlier queued write keeps failing', async () => {
		let now = 1_000_000;
		let failing = true;
		const { tracker, inputs } = harness({
			now: () => now,
			failWith: () =>
				failing ? new AppError({ code: 'DATABASE_ERROR', message: 'Storage worker exited (1).' }) : undefined,
		});
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		await tracker.flush(now);
		assert.strictEqual(tracker.pendingWriteCount(), 1);
		await tracker.recordActivity(JAVA, now);
		now += 2_000;
		await tracker.flush(now);
		assert.strictEqual(tracker.pendingWriteCount(), 2);
		failing = false;
		await tracker.tickIdle(now + 1_000);
		assert.strictEqual(inputs.length, 2);
		assert.strictEqual(tracker.pendingWriteCount(), 0);
	});

	test('should bound the queue of pending writes', async () => {
		let now = 1_000_000;
		const { tracker } = harness({
			now: () => now,
			failWith: () => new AppError({ code: 'DATABASE_LOCKED', message: 'Shared database stayed locked.' }),
		});
		for (let index = 0; index < 70; index += 1) {
			await tracker.recordActivity(TYPESCRIPT, now);
			now += 2_000;
			await tracker.flush(now);
		}
		assert.ok(tracker.pendingWriteCount() <= 64);
		assert.ok(tracker.droppedPendingWriteCount() > 0);
	});

	test('should queue the session and retry after a transient persistence failure', async () => {
		let now = 1_000_000;
		let failing = true;
		const { tracker, inputs } = harness({
			now: () => now,
			failWith: () =>
				failing ? new AppError({ code: 'DATABASE_LOCKED', message: 'Shared database stayed locked.' }) : undefined,
		});
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		await tracker.flush(now);
		assert.strictEqual(inputs.length, 0);
		assert.strictEqual(tracker.pendingWriteCount(), 1);
		failing = false;
		await tracker.tickIdle(now);
		assert.strictEqual(inputs.length, 1);
		assert.strictEqual(inputs[0].endTimeMs, 1_002_000);
		assert.strictEqual(tracker.pendingWriteCount(), 0);
	});

	test('should drop the session after a permanent persistence failure', async () => {
		let now = 1_000_000;
		const { tracker, inputs, warnings } = harness({
			now: () => now,
			failWith: () => new AppError({ code: 'SESSION_CONFLICT', message: 'Session belongs to another account.' }),
		});
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		await tracker.flush(now);
		assert.strictEqual(inputs.length, 0);
		assert.strictEqual(tracker.hasActiveSession(), false);
		assert.strictEqual(warnings.length, 1);
	});
});
