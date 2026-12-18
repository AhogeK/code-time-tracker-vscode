import * as assert from 'assert';
import { AppError } from '../common/errors';
import { ApiKeyStore } from '../common/secrets';
import { formatLocalDateTime } from '../storage/time';
import type { SyncApi } from '../sync/api';
import { createSyncBindingService, keyFingerprint, type SyncBindingService, type SyncStoragePort } from '../sync/binding';
import { SyncHttpError } from '../sync/http';
import { SyncStateStore, type PendingBinding, type SyncPreviousState } from '../sync/state';
import {
	MemoryMemento,
	MemorySecretStorage,
	createMemoryStorage,
	syntheticKey,
} from './sync-test-helpers';

const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DEVICE = '11111111-1111-4111-8111-111111111111';
const ORIGIN_A = 'https://ctt.example.test';
const SERVER_A = `${ORIGIN_A}/ctt-server`;
const KEY_A = syntheticKey('12');
const KEY_B = syntheticKey('34');

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((inner) => {
		resolve = inner;
	});
	return { promise, resolve };
}

function makeHarness(options: { storage?: SyncStoragePort } = {}) {
	const secrets = new MemorySecretStorage();
	const keyStore = new ApiKeyStore(secrets);
	const memento = new MemoryMemento();
	const state = new SyncStateStore(memento);
	const memoryStorage = createMemoryStorage(DEVICE);
	const storage = options.storage ?? memoryStorage.storage;
	const config = { syncEnabled: false, serverUrl: SERVER_A };
	const ownerEvents: Array<string | null> = [];
	const logs: string[] = [];
	const apiCreations: Array<{ expectedOrigin: string; serverOrigin: string }> = [];
	const apiCalls: Array<{ method: 'currentUser' | 'registerDevice'; apiKey: string; deviceId?: string }> = [];
	const behavior: {
		userId: string;
		getUserError?: unknown;
		getUserGate?: Promise<void>;
		registerError?: unknown;
		failSetSyncEnabledOnce: boolean;
		failSetSyncEnabledAlways: boolean;
		proxyIssue?: string;
	} = {
		userId: USER_A,
		failSetSyncEnabledOnce: false,
		failSetSyncEnabledAlways: false,
	};
	const now = new Date('2026-12-19T04:05:06Z');
	const api: SyncApi = {
		async getCurrentUser(apiKey: string) {
			apiCalls.push({ method: 'currentUser', apiKey });
			if (behavior.getUserGate !== undefined) {
				await behavior.getUserGate;
			}
			if (behavior.getUserError !== undefined) {
				throw behavior.getUserError;
			}
			return { id: behavior.userId };
		},
		async registerDevice(apiKey: string, request) {
			apiCalls.push({ method: 'registerDevice', apiKey, deviceId: request.deviceId });
			if (behavior.registerError !== undefined) {
				throw behavior.registerError;
			}
			return { id: request.deviceId };
		},
		async pull() {
			throw new Error('unexpected pull');
		},
		async push() {
			throw new Error('unexpected push');
		},
	};
	const service = createSyncBindingService({
		keyStore,
		state,
		storage,
		getServerUrl: () => config.serverUrl,
		createApi: (server, expectedOrigin) => {
			apiCreations.push({ expectedOrigin, serverOrigin: server.origin });
			return api;
		},
		buildDeviceMetadata: (deviceId) => ({
			deviceId,
			deviceName: 'synthetic-host',
			platform: 'macOS',
			ideName: 'VSCode',
			ideVersion: '1.151.0',
			appVersion: '0.8.0',
		}),
		getSyncEnabled: () => config.syncEnabled,
		setSyncEnabled: async (enabled) => {
			if (behavior.failSetSyncEnabledAlways) {
				throw new Error('config persistence failed');
			}
			if (behavior.failSetSyncEnabledOnce) {
				behavior.failSetSyncEnabledOnce = false;
				throw new Error('config persistence failed');
			}
			config.syncEnabled = enabled;
		},
		getProxyIssue: () => behavior.proxyIssue,
		now: () => now,
		onOwnerChange: (userId) => {
			ownerEvents.push(userId);
		},
		publicErrorMessage: (error) => error.code === 'SYNC_AUTH_FAILED'
			? 'The sync API key was rejected.'
			: 'The sync request failed.',
		logger: {
			warn: (message) => {
				logs.push(message);
			},
		},
	});
	return {
		service,
		secrets,
		keyStore,
		memento,
		state,
		storage,
		storageState: memoryStorage.state,
		config,
		ownerEvents,
		logs,
		apiCreations,
		apiCalls,
		behavior,
		now,
	};
}

async function seedBound(
	harness: ReturnType<typeof makeHarness>,
	userId = USER_A,
	origin = ORIGIN_A,
	key = KEY_A,
): Promise<void> {
	await harness.keyStore.save(key);
	await harness.state.setServerUserId(userId);
	await harness.state.setServerUserIdOrigin(origin);
	await harness.state.setKeyPrefix('cttak_Ab-_cd');
	await harness.state.setBoundOrigin(origin);
}

function previousState(userId = USER_A, origin = ORIGIN_A): SyncPreviousState {
	return {
		serverUserId: userId,
		serverUserIdOrigin: origin,
		keyPrefix: 'cttak_Ab-_cd',
		boundOrigin: origin,
		cursorResetPending: false,
		syncEnabled: false,
	};
}

function journal(overrides: Partial<PendingBinding> = {}): PendingBinding {
	return {
		previousState: previousState(),
		candidateUserId: USER_B,
		candidateOrigin: ORIGIN_A,
		candidateKeySha256: keyFingerprint(KEY_B),
		switchRequired: false,
		...overrides,
	};
}

suite('Sync binding service', () => {
	test('should bind on first use, register the same device once and persist only non-secret metadata', async () => {
		const harness = makeHarness();
		const result = await harness.service.bindApiKey(`  ${KEY_A}  `);
		assert.deepStrictEqual(result, { serverUserId: USER_A, apiKeyPrefix: 'cttak_Ab-_cd' });
		assert.strictEqual(harness.apiCalls.filter((call) => call.method === 'currentUser').length, 1);
		assert.strictEqual(harness.apiCalls.filter((call) => call.method === 'registerDevice').length, 1);
		assert.deepStrictEqual(harness.apiCalls[1], { method: 'registerDevice', apiKey: KEY_A, deviceId: DEVICE });
		assert.strictEqual(harness.config.syncEnabled, true);
		assert.strictEqual(harness.state.serverUserId, USER_A);
		assert.strictEqual(harness.state.serverUserIdOrigin, ORIGIN_A);
		assert.strictEqual(harness.state.boundOrigin, ORIGIN_A);
		assert.strictEqual(harness.state.keyPrefix, 'cttak_Ab-_cd');
		assert.strictEqual(harness.state.lastError, undefined);
		assert.deepStrictEqual(harness.state.pendingBinding, { status: 'none' });
		assert.deepStrictEqual(harness.ownerEvents, [USER_A]);
		assert.strictEqual(await harness.keyStore.get(), KEY_A);
		assert.ok(!JSON.stringify([...harness.memento.values.entries()]).includes(KEY_A));
	});

	test('should reject invalid key shapes and missing URL/proxy before storage or network', async () => {
		let storageCalls = 0;
		const harness = makeHarness({
			storage: {
				async getOrCreateInstallationId() {
					storageCalls += 1;
					return DEVICE;
				},
				async switchAccount() {
					throw new Error('unexpected switch');
				},
				async getLastSyncAt() {
					return null;
				},
			},
		});
		for (const key of [
			'',
			'cttak_short',
			'different_' + syntheticKey(),
			syntheticKey('12').slice(0, 46),
			syntheticKey('12') + 'x',
			syntheticKey('12').replace('Ab', 'A '),
		]) {
			await assert.rejects(
				() => harness.service.bindApiKey(key),
				(error: unknown) => error instanceof AppError && error.code === 'SYNC_INVALID_KEY',
			);
		}
		assert.strictEqual(storageCalls, 0);
		assert.strictEqual(harness.apiCreations.length, 0);

		harness.config.serverUrl = '';
		await assert.rejects(
			() => harness.service.bindApiKey(KEY_A),
			(error: unknown) => error instanceof AppError && error.code === 'SYNC_NOT_CONFIGURED',
		);
		assert.strictEqual(storageCalls, 0);
		assert.strictEqual(harness.apiCreations.length, 0);

		harness.config.serverUrl = SERVER_A;
		harness.behavior.proxyIssue = 'Proxy configuration is not supported for cloud sync.';
		await assert.rejects(
			() => harness.service.bindApiKey(KEY_A),
			(error: unknown) => error instanceof AppError && error.code === 'SYNC_PROXY_UNSUPPORTED',
		);
		assert.strictEqual(storageCalls, 0);
		assert.strictEqual(harness.apiCreations.length, 0);
	});

	test('should fail before fetch when storage is unavailable and leave no binding state', async () => {
		const harness = makeHarness({
			storage: {
				async getOrCreateInstallationId() {
					throw new Error('database unavailable');
				},
				async switchAccount() {
					throw new Error('unexpected');
				},
				async getLastSyncAt() {
					return null;
				},
			},
		});
		await assert.rejects(() => harness.service.bindApiKey(KEY_A), /database unavailable/);
		assert.strictEqual(harness.apiCreations.length, 0);
		assert.strictEqual(harness.apiCalls.length, 0);
		assert.strictEqual(await harness.keyStore.get(), undefined);
		assert.deepStrictEqual(harness.state.pendingBinding, { status: 'none' });
	});

	test('should keep testConnection read-only, origin-bound and usable while sync is disabled', async () => {
		const harness = makeHarness();
		await seedBound(harness);
		harness.config.syncEnabled = false;
		const result = await harness.service.testConnection();
		assert.deepStrictEqual(result, { serverUserId: USER_A, apiKeyPrefix: 'cttak_Ab-_cd' });
		assert.deepStrictEqual(harness.apiCreations[0], { expectedOrigin: ORIGIN_A, serverOrigin: ORIGIN_A });
		assert.strictEqual(harness.config.syncEnabled, false);
		assert.strictEqual(harness.state.serverUserId, USER_A);
		assert.deepStrictEqual(harness.ownerEvents, []);

		harness.config.serverUrl = 'https://other.example.test/ctt-server';
		const creationsBefore = harness.apiCreations.length;
		await assert.rejects(
			() => harness.service.testConnection(),
			(error: unknown) => error instanceof AppError && error.code === 'SYNC_NOT_BOUND',
		);
		assert.strictEqual(harness.apiCreations.length, creationsBefore);

		harness.config.serverUrl = SERVER_A;
		await harness.state.setBoundOrigin(undefined);
		await assert.rejects(
			() => harness.service.testConnection(),
			(error: unknown) => error instanceof AppError && error.code === 'SYNC_NOT_BOUND',
		);
		assert.strictEqual(harness.apiCreations.length, creationsBefore);
	});

	test('should seed first bind, same-account rebind, cross-origin state and switchable same-origin bind', async () => {
		const same = makeHarness();
		await seedBound(same);
		same.behavior.userId = USER_A;
		const sameResult = await same.service.bindApiKey(KEY_A);
		assert.strictEqual(sameResult.serverUserId, USER_A);
		assert.strictEqual(same.storageState.switchCalls.length, 0);
		assert.strictEqual(same.state.cursorResetPending, false);

		const crossOrigin = makeHarness();
		await seedBound(crossOrigin, USER_A, 'https://old.example.test');
		crossOrigin.config.serverUrl = 'https://new.example.test/ctt-server';
		crossOrigin.behavior.userId = USER_B;
		const crossResult = await crossOrigin.service.bindApiKey(KEY_B);
		assert.strictEqual(crossResult.serverUserId, USER_B);
		assert.strictEqual(crossOrigin.storageState.switchCalls.length, 0);
		assert.strictEqual(crossOrigin.state.serverUserId, USER_B);
		assert.strictEqual(crossOrigin.state.serverUserIdOrigin, 'https://new.example.test');
		assert.strictEqual(crossOrigin.state.boundOrigin, 'https://new.example.test');

		const switched = makeHarness();
		await seedBound(switched);
		switched.behavior.userId = USER_B;
		const switchedResult = await switched.service.bindApiKey(KEY_B);
		assert.strictEqual(switchedResult.serverUserId, USER_B);
		assert.deepStrictEqual(switched.storageState.switchCalls, [{
			previousUserId: USER_A,
			installationId: DEVICE,
			deviceId: DEVICE,
			syncedAt: formatLocalDateTime(switched.now),
		}]);
		assert.strictEqual(switched.state.serverUserId, USER_B);
		assert.strictEqual(switched.state.cursorResetPending, true);
		assert.strictEqual(switched.config.syncEnabled, true);
		assert.deepStrictEqual(switched.ownerEvents, [USER_B]);
	});

	test('should abort 409 without local mutation and roll back staged writes before any switch', async () => {
		const conflict = makeHarness();
		await seedBound(conflict);
		conflict.behavior.registerError = new SyncHttpError({
			code: 'SYNC_DEVICE_CONFLICT',
			httpStatus: 409,
			serverCode: 'DEVICE_001',
		});
		await assert.rejects(
			() => conflict.service.bindApiKey(KEY_B),
			(error: unknown) => error instanceof AppError && error.code === 'SYNC_DEVICE_CONFLICT',
		);
		assert.strictEqual(await conflict.keyStore.get(), KEY_A);
		assert.strictEqual(conflict.state.serverUserId, USER_A);
		assert.strictEqual(conflict.state.boundOrigin, ORIGIN_A);
		assert.strictEqual(conflict.storageState.switchCalls.length, 0);
		assert.deepStrictEqual(conflict.ownerEvents, []);
		assert.deepStrictEqual(conflict.state.pendingBinding, { status: 'none' });

		const rollback = makeHarness();
		await seedBound(rollback);
		rollback.behavior.userId = USER_B;
		rollback.behavior.failSetSyncEnabledOnce = true;
		await assert.rejects(() => rollback.service.bindApiKey(KEY_B), /config persistence failed/);
		assert.strictEqual(await rollback.keyStore.get(), KEY_A);
		assert.strictEqual(rollback.state.serverUserId, USER_A);
		assert.strictEqual(rollback.state.boundOrigin, ORIGIN_A);
		assert.strictEqual(rollback.state.keyPrefix, 'cttak_Ab-_cd');
		assert.strictEqual(rollback.state.cursorResetPending, false);
		assert.strictEqual(rollback.config.syncEnabled, false);
		assert.strictEqual(rollback.storageState.switchCalls.length, 0);
		assert.deepStrictEqual(rollback.state.pendingBinding, { status: 'none' });
	});

	test('should restore staged state when switchAccount fails', async () => {
		const harness = makeHarness();
		await seedBound(harness);
		harness.behavior.userId = USER_B;
		harness.storageState.failSwitch = true;
		await assert.rejects(() => harness.service.bindApiKey(KEY_B), /switch failed/);
		assert.strictEqual(harness.storageState.switchCalls.length, 1);
		assert.strictEqual(await harness.keyStore.get(), KEY_A);
		assert.strictEqual(harness.state.serverUserId, USER_A);
		assert.strictEqual(harness.state.serverUserIdOrigin, ORIGIN_A);
		assert.strictEqual(harness.state.boundOrigin, ORIGIN_A);
		assert.strictEqual(harness.state.keyPrefix, 'cttak_Ab-_cd');
		assert.strictEqual(harness.state.cursorResetPending, false);
		assert.strictEqual(harness.config.syncEnabled, false);
		assert.deepStrictEqual(harness.state.pendingBinding, { status: 'none' });
	});

	test('should unbind key/prefix/error while keeping same-origin switch state and marker', async () => {
		const harness = makeHarness();
		await harness.service.bindApiKey(KEY_A);
		await harness.state.setCursorResetPending(true);
		await harness.state.setLastError({ code: 'SYNC_SERVER', staticUserMessage: 'The sync server returned an error.' });
		await harness.service.unbindApiKey();
		assert.strictEqual(await harness.keyStore.get(), undefined);
		assert.strictEqual(harness.config.syncEnabled, false);
		assert.strictEqual(harness.state.boundOrigin, undefined);
		assert.strictEqual(harness.state.keyPrefix, undefined);
		assert.strictEqual(harness.state.lastError, undefined);
		assert.strictEqual(harness.state.serverUserId, USER_A);
		assert.strictEqual(harness.state.serverUserIdOrigin, ORIGIN_A);
		assert.strictEqual(harness.state.cursorResetPending, true);
		assert.deepStrictEqual(harness.ownerEvents, [USER_A, null]);
		assert.strictEqual(harness.storageState.switchCalls.length, 0);
	});

	test('should recover journal phases, SHA fingerprints and malformed journals fail-closed', async () => {
		// Crash before the candidate key was saved: current secret is the previous key.
		const beforeSave = makeHarness();
		await seedBound(beforeSave);
		beforeSave.memento.values.set('codeTimeTracker.sync.boundOrigin', undefined);
		await beforeSave.state.setPendingBinding(journal());
		await beforeSave.service.initialize();
		assert.strictEqual(beforeSave.state.serverUserId, USER_A);
		assert.strictEqual(beforeSave.state.boundOrigin, ORIGIN_A);
		assert.deepStrictEqual(beforeSave.state.pendingBinding, { status: 'none' });
		assert.strictEqual(beforeSave.storageState.switchCalls.length, 0);

		// Crash after candidate key was saved, before switch: recover completes candidate.
		const afterKey = makeHarness();
		await seedBound(afterKey);
		await afterKey.keyStore.save(KEY_B);
		await afterKey.memento.update('codeTimeTracker.sync.boundOrigin', undefined);
		await afterKey.state.setPendingBinding(journal({
			switchRequired: true,
			previousServerUserId: USER_A,
			previousServerUserIdOrigin: ORIGIN_A,
		}));
		await afterKey.service.initialize();
		assert.strictEqual(afterKey.state.serverUserId, USER_B);
		assert.strictEqual(afterKey.state.boundOrigin, ORIGIN_A);
		assert.strictEqual(afterKey.state.cursorResetPending, true);
		assert.strictEqual(afterKey.storageState.switchCalls.length, 1);
		assert.deepStrictEqual(afterKey.state.pendingBinding, { status: 'none' });
		assert.deepStrictEqual(afterKey.ownerEvents, [USER_B]);

		// Same display prefix but different key must NOT be mistaken for the candidate.
		const collision = makeHarness();
		await seedBound(collision, USER_A, ORIGIN_A, KEY_A);
		await collision.state.setPendingBinding(journal({
			candidateKeySha256: keyFingerprint(KEY_B),
			switchRequired: true,
			previousServerUserId: USER_A,
			previousServerUserIdOrigin: ORIGIN_A,
		}));
		await collision.service.initialize();
		assert.strictEqual(await collision.keyStore.get(), KEY_A);
		assert.strictEqual(collision.state.serverUserId, USER_A);
		assert.strictEqual(collision.state.boundOrigin, ORIGIN_A);
		assert.strictEqual(collision.storageState.switchCalls.length, 0);
		assert.deepStrictEqual(collision.state.pendingBinding, { status: 'none' });

		// Malformed journal blocks every automatic path and preserves credentials.
		const malformed = makeHarness();
		await seedBound(malformed);
		malformed.memento.values.set('codeTimeTracker.sync.pendingBinding', { bad: true });
		await assert.rejects(
			() => malformed.service.initialize(),
			(error: unknown) => error instanceof AppError && error.code === 'SYNC_RECOVERY_REQUIRED',
		);
		await assert.rejects(
			() => malformed.service.bindApiKey(KEY_A),
			(error: unknown) => error instanceof AppError && error.code === 'SYNC_RECOVERY_REQUIRED',
		);
		await assert.rejects(
			() => malformed.service.testConnection(),
			(error: unknown) => error instanceof AppError && error.code === 'SYNC_RECOVERY_REQUIRED',
		);
		assert.strictEqual(await malformed.keyStore.get(), KEY_A);
		assert.deepStrictEqual(malformed.state.pendingBinding, { status: 'invalid' });

		// The explicit unbind is the user-facing escape hatch for an unusable journal: an
		// unreadable journal cannot tell whether a staged owner ever switched, so the owner is
		// discarded and the next bind must reset the cursor.
		await malformed.service.unbindApiKey();
		assert.strictEqual(await malformed.keyStore.get(), undefined);
		assert.deepStrictEqual(malformed.state.pendingBinding, { status: 'none' });
		assert.strictEqual(malformed.state.boundOrigin, undefined);
		assert.strictEqual(malformed.state.keyPrefix, undefined);
		assert.strictEqual(malformed.state.serverUserId, undefined);
		assert.strictEqual(malformed.state.serverUserIdOrigin, undefined);
		assert.strictEqual(malformed.state.cursorResetPending, true);
	});

	test('should keep journal on clear failure after switch, then recover idempotently', async () => {
		const harness = makeHarness();
		await seedBound(harness);
		harness.behavior.userId = USER_B;
		const original = harness.state.setPendingBinding.bind(harness.state);
		let failed = false;
		harness.state.setPendingBinding = async (value) => {
			if (value === undefined && !failed) {
				failed = true;
				throw new Error('journal clear failed');
			}
			await original(value);
		};
		await assert.rejects(
			() => harness.service.bindApiKey(KEY_B),
			(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
		);
		assert.strictEqual(harness.storageState.switchCalls.length, 1);
		assert.strictEqual(harness.state.pendingBinding.status, 'valid');
		assert.strictEqual(await harness.keyStore.get(), KEY_B);
		await harness.service.recoverPendingBinding();
		assert.strictEqual(harness.storageState.switchCalls.length, 2);
		assert.strictEqual(harness.state.pendingBinding.status, 'none');
		assert.strictEqual(harness.state.serverUserId, USER_B);
	});

	test('should recover with a whitespace-padded input hash over the trimmed stored key', async () => {
		const harness = makeHarness();
		await seedBound(harness);
		harness.behavior.userId = USER_B;
		await harness.service.bindApiKey(KEY_B);
		await harness.state.setPendingBinding(journal());
		await harness.memento.update('codeTimeTracker.sync.boundOrigin', undefined);
		await harness.service.initialize();
		assert.strictEqual(await harness.keyStore.get(), KEY_B);
		assert.strictEqual(harness.state.pendingBinding.status, 'none');
	});

	test('should support withDeviceRecovery and terminal failures with shared gate', async () => {
		const harness = makeHarness();
		await harness.service.bindApiKey(KEY_A);
		const registrationsBefore = harness.apiCalls.filter((call) => call.method === 'registerDevice').length;
		let attempts = 0;
		const result = await harness.service.withDeviceRecovery(async (_key, _api) => {
			attempts += 1;
			if (attempts === 1) {
				throw new SyncHttpError({ code: 'SYNC_SERVER', httpStatus: 404, serverCode: 'COMMON_002' });
			}
			return 'ok';
		});
		assert.strictEqual(result, 'ok');
		assert.strictEqual(attempts, 2);
		assert.strictEqual(
			harness.apiCalls.filter((call) => call.method === 'registerDevice').length,
			registrationsBefore + 1,
		);

		const authError = new SyncHttpError({ code: 'SYNC_AUTH_FAILED', httpStatus: 401, serverCode: 'AUTH_010' });
		const registersAfter = harness.apiCalls.filter((call) => call.method === 'registerDevice').length;
		await assert.rejects(
			() => harness.service.withDeviceRecovery(async () => {
				throw authError;
			}),
			(error: unknown) => error === authError,
		);
		assert.strictEqual(harness.apiCalls.filter((call) => call.method === 'registerDevice').length, registersAfter);
	});

	test('should expose bounded status and structured failure state without raw messages', async () => {
		const harness = makeHarness();
		await harness.service.bindApiKey(KEY_A);
		harness.storageState.lastSyncAt = '2026-12-19T00:00:00';
		await harness.service.recordFailure(new AppError({
			code: 'SYNC_AUTH_FAILED',
			message: 'raw /tmp/private token=secret-value',
			traceId: 'trace-1',
		}));
		const status = await harness.service.getStatus();
		assert.strictEqual(status.bound, true);
		assert.strictEqual(status.apiKeyPrefix, 'cttak_Ab-_cd');
		assert.strictEqual(status.serverUserId, USER_A);
		assert.strictEqual(status.lastSyncAt, '2026-12-19T00:00:00');
		assert.deepStrictEqual(status.lastError, {
			code: 'SYNC_AUTH_FAILED',
			traceId: 'trace-1',
			staticUserMessage: 'The sync API key was rejected.',
		});
		assert.ok(!JSON.stringify(status).includes('secret-value'));
		await harness.service.clearFailure();
		assert.strictEqual(harness.state.lastError, undefined);
		harness.config.serverUrl = 'https://other.example.test/ctt-server';
		const mismatched = await harness.service.getStatus();
		assert.strictEqual(mismatched.bound, false);
		assert.strictEqual(mismatched.apiKeyPrefix, undefined);
	});

	test('should publish the persisted owner on startup', async () => {
		const harness = makeHarness();
		await seedBound(harness);
		await harness.service.initialize();
		assert.deepStrictEqual(harness.ownerEvents, [USER_A]);

		const unbound = makeHarness();
		await unbound.service.initialize();
		assert.deepStrictEqual(unbound.ownerEvents, [null]);
	});

	test('should keep the original failure when the rollback itself fails', async () => {
		const harness = makeHarness();
		await seedBound(harness);
		harness.behavior.userId = USER_B;
		harness.behavior.failSetSyncEnabledAlways = true;
		await assert.rejects(
			() => harness.service.bindApiKey(KEY_B),
			(error: unknown) => error instanceof Error && /config persistence failed/.test(error.message),
		);
		assert.deepStrictEqual(harness.logs, ['Sync binding rollback failed.']);
		assert.strictEqual(harness.state.pendingBinding.status, 'valid');
	});

	test('should block concurrent binding operations and expose assertSyncReady failures', async () => {
		const harness = makeHarness();
		await seedBound(harness);
		harness.behavior.userId = USER_B;
		const gate = deferred<void>();
		harness.behavior.getUserGate = gate.promise;
		const pendingBind = harness.service.bindApiKey(KEY_B);
		await Promise.resolve();
		await assert.rejects(
			() => harness.service.testConnection(),
			(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID',
		);
		gate.resolve();
		await pendingBind;
		await harness.service.assertSyncReady();

		const unbound = makeHarness();
		await assert.rejects(
			() => unbound.service.assertSyncReady(),
			(error: unknown) => error instanceof AppError && error.code === 'SYNC_NOT_CONFIGURED',
		);

		const malformedKey = makeHarness();
		await seedBound(malformedKey, USER_A, ORIGIN_A, 'cttak_bad');
		await assert.rejects(
			() => malformedKey.service.assertSyncReady(),
			(error: unknown) => error instanceof AppError && error.code === 'SYNC_INVALID_KEY',
		);
	});
});
