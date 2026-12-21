import * as assert from 'assert';
import { AppError } from '../common/errors';
import type { OwnerScope, SessionCheckpointInput } from '../storage/models';
import { SessionTracker } from '../tracking/tracker';

const UNBOUND: OwnerScope = { kind: 'unbound' };

interface TrackerHarness {
	readonly tracker: SessionTracker;
	readonly inputs: SessionCheckpointInput[];
	readonly warnings: string[];
	readonly warningTags: unknown[];
	readonly debugLogs: string[];
	readonly uuids: string[];
}

function harness(options: {
	readonly now: () => number;
	readonly idleThresholdMs?: number | (() => number);
	readonly checkpointIntervalMs?: number;
	readonly failWith?: () => AppError | undefined;
	readonly onSessionStarted?: () => void;
}): TrackerHarness {
	const inputs: SessionCheckpointInput[] = [];
	const warnings: string[] = [];
	const warningTags: unknown[] = [];
	const debugLogs: string[] = [];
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
		onSessionStarted: options.onSessionStarted,
		logger: {
			debug: (message: string) => debugLogs.push(message),
			warn: (message: string, error?: unknown) => {
				warnings.push(message);
				warningTags.push(error);
			},
		},
	});
	return { tracker, inputs, warnings, warningTags, debugLogs, uuids };
}

const TYPESCRIPT = { projectKey: 'file:///work/repo', projectName: 'repo', language: 'typescript' };
const JAVA = { projectKey: 'file:///work/repo', projectName: 'repo', language: 'java' };
const OTHER_PROJECT = { projectKey: 'file:///work/other', projectName: 'other', language: 'typescript' };

suite('Session tracker state machine', () => {
	test('should report session starts so the UI can reload time persisted by other windows', async () => {
		let now = 1_000_000;
		let starts = 0;
		const { tracker } = harness({ now: () => now, onSessionStarted: () => (starts += 1) });
		await tracker.recordActivity(TYPESCRIPT, now);
		assert.strictEqual(starts, 1);
		now += 2_000;
		await tracker.recordActivity(TYPESCRIPT, now);
		assert.strictEqual(starts, 1);
		now += 61_000;
		await tracker.recordActivity(TYPESCRIPT, now);
		assert.strictEqual(starts, 2);
		now += 2_000;
		await tracker.recordActivity(JAVA, now);
		assert.strictEqual(starts, 3);
	});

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
		const { tracker, inputs, warnings, warningTags } = harness({
			now: () => now,
			failWith: () => new AppError({ code: 'SESSION_CONFLICT', message: 'Session belongs to another account.' }),
		});
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		await tracker.flush(now);
		assert.strictEqual(inputs.length, 0);
		assert.strictEqual(tracker.pendingWriteCount(), 0);
		assert.strictEqual(tracker.hasActiveSession(), false);
		assert.deepStrictEqual(warnings, ['Dropped a coding session after a permanent storage error.']);
		assert.deepStrictEqual(warningTags, ['SESSION_CONFLICT']);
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
		const { tracker, warnings } = harness({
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
		assert.ok(warnings.includes('Dropped the oldest pending coding session because too many writes were queued.'));
		assert.ok(warnings.every((warning) => !warning.includes('repo')));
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
		const { tracker, inputs, warnings, warningTags } = harness({
			now: () => now,
			failWith: () => new AppError({ code: 'SESSION_CONFLICT', message: 'Session belongs to another account.' }),
		});
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		await tracker.flush(now);
		assert.strictEqual(inputs.length, 0);
		assert.strictEqual(tracker.hasActiveSession(), false);
		assert.deepStrictEqual(warnings, ['Dropped a coding session after a permanent storage error.']);
		assert.deepStrictEqual(warningTags, ['SESSION_CONFLICT']);
	});

	test('should debug-log session start and final flush with rounded duration', async () => {
		let now = 1_000_000;
		const { tracker, debugLogs } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		assert.deepStrictEqual(debugLogs, ['Coding session started (language=typescript).']);
		now += 2_600;
		await tracker.recordActivity(TYPESCRIPT, now);
		await tracker.flush(now);
		assert.deepStrictEqual(debugLogs, [
			'Coding session started (language=typescript).',
			'Coding session flushed (duration=3s, language=typescript).',
		]);
		assert.ok(debugLogs.every((line) => !line.includes(TYPESCRIPT.projectName)));
	});

	test('should debug-log checkpoint and final flushes separately', async () => {
		let now = 1_000_000;
		const { tracker, debugLogs } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 31_000;
		await tracker.tickIdle(now);
		now += 1_000;
		await tracker.flush(now);
		assert.deepStrictEqual(debugLogs, [
			'Coding session started (language=typescript).',
			'Coding session flushed (duration=2s, language=typescript).',
			'Coding session flushed (duration=34s, language=typescript).',
		]);
	});

	test('should debug-log a new session start when the language changes', async () => {
		let now = 1_000_000;
		const { tracker, debugLogs } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 4_000;
		await tracker.recordActivity(JAVA, now);
		now += 3_000;
		await tracker.flush(now);
		assert.deepStrictEqual(debugLogs, [
			'Coding session started (language=typescript).',
			'Coding session flushed (duration=4s, language=typescript).',
			'Coding session started (language=java).',
			'Coding session flushed (duration=3s, language=java).',
		]);
	});

	test('should not log a flush when the write was skipped or retried', async () => {
		let now = 1_000_000;
		let failure: AppError | undefined = new AppError({
			code: 'DATABASE_LOCKED',
			message: 'Shared database stayed locked.',
		});
		const { tracker, debugLogs, warnings, warningTags } = harness({
			now: () => now,
			failWith: () => failure,
		});
		await tracker.recordActivity(TYPESCRIPT, now);
		await tracker.recordActivity(TYPESCRIPT, now + 300);
		await tracker.flush(now + 300);
		assert.deepStrictEqual(debugLogs, ['Coding session started (language=typescript).']);
		assert.deepStrictEqual(warnings, []);
		assert.deepStrictEqual(warningTags, []);
		failure = undefined;
		// A fresh active session that succeeds logs its flush.
		now += 2_000;
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		await tracker.flush(now);
		assert.deepStrictEqual(debugLogs, [
			'Coding session started (language=typescript).',
			'Coding session started (language=typescript).',
			'Coding session flushed (duration=2s, language=typescript).',
		]);
	});

	test('should warn once per transient error code with fixed text and safe tags only', async () => {
		let now = 1_000_000;
		let failureCode: 'DATABASE_LOCKED' | 'DATABASE_ERROR' | undefined = 'DATABASE_LOCKED';
		const { tracker, warnings, warningTags, debugLogs } = harness({
			now: () => now,
			failWith: () =>
				failureCode === undefined
					? undefined
					: new AppError({
							code: failureCode,
							message: `private detail ${TYPESCRIPT.projectName} /tmp/secret`,
						}),
		});
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		await tracker.flush(now);
		assert.deepStrictEqual(warnings, ['Could not persist a coding session; retrying later.']);
		assert.deepStrictEqual(warningTags, ['DATABASE_LOCKED']);

		failureCode = 'DATABASE_ERROR';
		await tracker.flush(now);
		assert.deepStrictEqual(warnings, [
			'Could not persist a coding session; retrying later.',
			'Could not persist a coding session; retrying later.',
		]);
		assert.deepStrictEqual(warningTags, ['DATABASE_LOCKED', 'DATABASE_ERROR']);

		failureCode = undefined;
		await tracker.tickIdle(now);
		now += 2_000;
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		failureCode = 'DATABASE_LOCKED';
		await tracker.flush(now);
		assert.strictEqual(warnings.length, 3);
		assert.strictEqual(warningTags[2], 'DATABASE_LOCKED');
		assert.ok(warningTags.every((tag) => typeof tag === 'string' && !tag.includes('private detail')));
		const allLogs = [...warnings, ...debugLogs].join('\n');
		assert.ok(!allLogs.includes(TYPESCRIPT.projectName));
		assert.ok(!allLogs.includes('/tmp/secret'));
	});

	test('should use the Error name tag for non-AppError permanent failures', async () => {
		let now = 1_000_000;
		const { tracker, warnings, warningTags } = harness({
			now: () => now,
			failWith: () => {
				throw new TypeError('raw detail with project repo');
			},
		});
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 2_000;
		await tracker.flush(now);
		assert.deepStrictEqual(warnings, ['Dropped a coding session after a permanent storage error.']);
		assert.deepStrictEqual(warningTags, ['TypeError']);
	});

	test('should expose the running session snapshot for live display', async () => {
		let now = 1_000_000;
		const { tracker } = harness({ now: () => now });
		assert.strictEqual(tracker.currentSession(), undefined);
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 5_000;
		await tracker.recordActivity(TYPESCRIPT, now);
		assert.deepStrictEqual(tracker.currentSession(), {
			projectName: TYPESCRIPT.projectName,
			startTimeMs: 1_000_000,
			lastActivityMs: 1_005_000,
		});
		await tracker.flush(now);
		assert.strictEqual(tracker.currentSession(), undefined);
	});

	test('should report the last checkpoint end on the session snapshot', async () => {
		let now = 1_000_000;
		const { tracker, inputs } = harness({ now: () => now, checkpointIntervalMs: 30_000 });
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 10_000;
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 25_000;
		await tracker.tickIdle(now);
		assert.strictEqual(inputs.length, 1);
		assert.strictEqual(tracker.currentSession()?.lastPersistedEndMs, 1_010_000);
	});

	test('should finalize the session when its workspace folder is removed', async () => {
		let now = 1_000_000;
		const { tracker, inputs } = harness({ now: () => now });
		await tracker.recordActivity(TYPESCRIPT, now);
		now += 10_000;
		await tracker.recordActivity(TYPESCRIPT, now);
		await tracker.handleProjectsRemoved(['file:///work/other'], now);
		assert.strictEqual(inputs.length, 0);
		assert.strictEqual(tracker.hasActiveSession(), true);
		await tracker.handleProjectsRemoved(['file:///work/repo'], now);
		assert.strictEqual(inputs.length, 1);
		assert.strictEqual(inputs[0].endTimeMs, now);
		assert.strictEqual(tracker.hasActiveSession(), false);
	});
});
