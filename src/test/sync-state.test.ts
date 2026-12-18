import * as assert from 'assert';
import { SYNC_STATE_KEYS, SyncStateStore, type PendingBinding, type SyncPreviousState } from '../sync/state';
import { MemoryMemento, syntheticKey } from './sync-test-helpers';

const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORIGIN_A = 'https://ctt-a.example.test';
const ORIGIN_B = 'https://ctt-b.example.test';
const DIGEST = 'a'.repeat(64);

function pending(overrides: Partial<PendingBinding> = {}): PendingBinding {
	const previousState: SyncPreviousState = {
		serverUserId: USER_A,
		serverUserIdOrigin: ORIGIN_A,
		keyPrefix: 'cttak_Ab-_cd',
		boundOrigin: ORIGIN_A,
		cursorResetPending: false,
		syncEnabled: false,
	};
	return {
		previousState,
		candidateUserId: USER_B,
		candidateOrigin: ORIGIN_B,
		candidateKeySha256: DIGEST,
		switchRequired: false,
		...overrides,
	};
}

suite('Sync state store', () => {
	test('should round-trip non-secret metadata and capture/restore snapshots', async () => {
		const memento = new MemoryMemento();
		const state = new SyncStateStore(memento);
		const err = { code: 'SYNC_AUTH_FAILED' as const, traceId: 'trace-123', staticUserMessage: 'The sync API key was rejected.' };
		await state.setServerUserId(USER_A);
		await state.setServerUserIdOrigin(ORIGIN_A);
		await state.setKeyPrefix('cttak_Ab-_cd');
		await state.setBoundOrigin(ORIGIN_A);
		await state.setLastError(err);
		await state.setCursorResetPending(true);
		const snapshot = await state.snapshot(true);
		assert.deepStrictEqual(snapshot, {
			serverUserId: USER_A,
			serverUserIdOrigin: ORIGIN_A,
			keyPrefix: 'cttak_Ab-_cd',
			boundOrigin: ORIGIN_A,
			lastError: err,
			cursorResetPending: true,
			syncEnabled: true,
		});
		await state.setServerUserId(USER_B);
		await state.setBoundOrigin(ORIGIN_B);
		await state.setCursorResetPending(false);
		await state.restore(snapshot);
		assert.strictEqual(state.serverUserId, USER_A);
		assert.strictEqual(state.boundOrigin, ORIGIN_A);
		assert.deepStrictEqual(state.lastError, err);
		assert.strictEqual(state.cursorResetPending, true);
	});

	test('should ignore malformed ordinary fields defensively', () => {
		const memento = new MemoryMemento();
		memento.values.set(SYNC_STATE_KEYS.serverUserId, 'not-a-uuid');
		memento.values.set(SYNC_STATE_KEYS.serverUserIdOrigin, 'https://ctt.example.test/path');
		memento.values.set(SYNC_STATE_KEYS.keyPrefix, 'short');
		memento.values.set(SYNC_STATE_KEYS.boundOrigin, 'http://user:pw@example' + '.test');
		memento.values.set(SYNC_STATE_KEYS.lastError, { code: 'BAD', staticUserMessage: 'x' });
		memento.values.set(SYNC_STATE_KEYS.cursorResetPending, 'yes');
		const state = new SyncStateStore(memento);
		assert.strictEqual(state.serverUserId, undefined);
		assert.strictEqual(state.serverUserIdOrigin, undefined);
		assert.strictEqual(state.keyPrefix, undefined);
		assert.strictEqual(state.boundOrigin, undefined);
		assert.strictEqual(state.lastError, undefined);
		assert.strictEqual(state.cursorResetPending, false);
	});

	test('should distinguish absent and fail-closed malformed pending journals', async () => {
		const memento = new MemoryMemento();
		const state = new SyncStateStore(memento);
		assert.deepStrictEqual(state.pendingBinding, { status: 'none' });

		await state.setPendingBinding(pending());
		assert.deepStrictEqual(state.pendingBinding, { status: 'valid', value: pending() });
		await state.setPendingBinding(undefined);
		assert.deepStrictEqual(state.pendingBinding, { status: 'none' });

		memento.values.set(SYNC_STATE_KEYS.pendingBinding, { unexpected: true });
		assert.deepStrictEqual(state.pendingBinding, { status: 'invalid' });
		memento.values.set(SYNC_STATE_KEYS.pendingBinding, pending({ candidateKeySha256: 'short' }));
		assert.deepStrictEqual(state.pendingBinding, { status: 'invalid' });
		memento.values.set(SYNC_STATE_KEYS.pendingBinding, pending({
			switchRequired: true,
			previousServerUserId: USER_A,
			previousServerUserIdOrigin: ORIGIN_A,
		}));
		assert.deepStrictEqual(state.pendingBinding, { status: 'invalid' });
	});

	test('should round-trip the pending replay marker outside binding snapshots', async () => {
		const memento = new MemoryMemento();
		const state = new SyncStateStore(memento);
		assert.strictEqual(state.pendingReplay, undefined);
		const marker = {
			userId: USER_A,
			deviceId: '11111111-1111-4111-8111-111111111111',
			fromChangeId: 42,
		};
		await state.setPendingReplay(marker);
		assert.deepStrictEqual(state.pendingReplay, marker);
		const snapshot = await state.snapshot(true);
		assert.strictEqual('pendingReplay' in snapshot, false);
		await state.setPendingReplay(undefined);
		assert.strictEqual(state.pendingReplay, undefined);
		await state.setPendingReplay(marker);
		await state.restore(snapshot);
		assert.deepStrictEqual(state.pendingReplay, marker);
	});

	test('should ignore malformed pending replay markers and reject invalid writes', async () => {
		const memento = new MemoryMemento();
		const state = new SyncStateStore(memento);
		const deviceId = '11111111-1111-4111-8111-111111111111';
		const badValues: unknown[] = [
			null,
			[],
			'raw',
			{ userId: 'bad', deviceId, fromChangeId: 1 },
			{ userId: USER_A, deviceId: 'bad', fromChangeId: 1 },
			{ userId: USER_A, deviceId, fromChangeId: -1 },
			{ userId: USER_A, deviceId, fromChangeId: 1.5 },
			{ userId: USER_A, deviceId, fromChangeId: Number.MAX_SAFE_INTEGER + 1 },
			{ userId: USER_A, deviceId, fromChangeId: '1' },
			{ userId: USER_A, deviceId, fromChangeId: 1, extra: true },
		];
		for (const bad of badValues) {
			memento.values.set(SYNC_STATE_KEYS.pendingReplay, bad);
			assert.strictEqual(state.pendingReplay, undefined);
		}
		for (const bad of badValues.slice(3)) {
			await assert.rejects(
				() => state.setPendingReplay(bad as never),
				/Invalid pending replay marker/,
			);
		}
	});

	test('should reject invalid values on write and never store raw keys', async () => {
		const memento = new MemoryMemento();
		const state = new SyncStateStore(memento);
		await assert.rejects(() => state.setServerUserId('bad'), /Invalid server user id/);
		await assert.rejects(() => state.setBoundOrigin('https://ctt.example.test/path'), /Invalid bound origin/);
		await assert.rejects(async () => {
			await state.setLastError({ code: 'SYNC_SERVER', staticUserMessage: 'bad\nmessage' });
		}, /Invalid sync error state/);
		await assert.rejects(() => state.setPendingBinding(pending({ candidateKeySha256: 'bad' })), /Invalid pending binding/);
		const raw = JSON.stringify([...memento.values.entries()]);
		const key = syntheticKey();
		assert.ok(!raw.includes(key));
	});
});
