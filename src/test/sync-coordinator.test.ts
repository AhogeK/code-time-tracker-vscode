import * as assert from 'assert';
import * as http from 'http';
import { AppError } from '../common/errors';
import type {
	BoundOwnerScope,
	CodingSessionRecord,
	OwnerScope,
	SyncedMarkRow,
	SyncedSessionInput,
} from '../storage/models';
import { createSyncApi, type RegisterDeviceRequest, type SyncApi } from '../sync/api';
import { SYNC_BINDING_BUSY_MESSAGE } from '../sync/binding';
import {
	createSyncCoordinator,
	PUSH_BATCH_SIZE,
	REPLAY_PROBE_INTERVAL_MS,
	type SyncCoordinator,
	type SyncCoordinatorBinding,
	type SyncRunSettings,
} from '../sync/coordinator';
import { withDeviceRecovery } from '../sync/device';
import {
	SyncHttpError,
	type SyncFetch,
	type SyncFetchResponse,
} from '../sync/http';
import type { PendingReplay } from '../sync/state';
import { canonicalizeServerUrl } from '../sync/server-url';
import type { SyncChange, SyncPullRequest, SyncPullResponse, SyncPushRequest, SyncPushResponse } from '../sync/types';
import { syntheticKey } from './sync-test-helpers';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DEVICE = '11111111-1111-4111-8111-111111111111';
const OTHER_DEVICE = '22222222-2222-4222-8222-222222222222';
const SERVER_SESSION = '33333333-3333-4333-8333-333333333333';
const SESSION_A = '44444444-4444-4444-8444-444444444444';
const SESSION_B = '55555555-5555-4555-8555-555555555555';
const SESSION_C = '66666666-6666-4666-8666-666666666666';
const SESSION_D = '77777777-7777-4777-8777-777777777777';
const API_KEY = syntheticKey('12');
const SERVER_URL = 'https://ctt.example.test/ctt-server';
const NOW = new Date('2026-12-19T04:05:06Z');

function uuidFor(index: number): string {
	return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

function baseRecord(overrides: Partial<CodingSessionRecord> = {}): CodingSessionRecord {
	return {
		sessionUuid: SESSION_A,
		userId: '',
		projectName: 'project-a',
		language: 'TypeScript',
		platform: 'macOS',
		ideName: 'VSCode',
		ideVersion: '1.151.0',
		startTime: '2026-12-19T04:00:00',
		endTime: '2026-12-19T05:00:00',
		lastModified: '2026-12-19T04:00:00',
		isDeleted: false,
		isSynced: false,
		syncedAt: null,
		syncVersion: 0,
		ownerUserId: OWNER,
		...overrides,
	};
}

/** Models ctt-server: replayFromChangeId is an exclusive lower bound query (changeId > cursor). */
function exclusivePullHandler(
	changes: readonly SyncChange[],
	persistedWatermark: number,
): (request: SyncPullRequest) => SyncPullResponse {
	const ordered = [...changes].sort((left, right) => left.changeId - right.changeId);
	return (request) => {
		const queryCursor =
			request.replayFromChangeId !== undefined
				? Math.min(request.replayFromChangeId, persistedWatermark)
				: Math.max(persistedWatermark, request.lastPulledChangeId);
		const page = ordered.filter((change) => change.changeId > queryCursor);
		const lastChangeId = page.length === 0 ? queryCursor : page[page.length - 1].changeId;
		return { changes: page, nextCursor: lastChangeId, hasMore: false };
	};
}

function syncChange(overrides: Partial<SyncChange> = {}): SyncChange {
	return {
		changeId: 1,
		sessionId: SERVER_SESSION,
		sessionUuid: SESSION_A,
		op: 'UPSERT',
		serverVersion: 1,
		happenedAt: '2026-12-19T04:05:06Z',
		projectName: 'remote-project',
		language: 'TypeScript',
		startTime: '2026-12-19T04:00:00Z',
		endTime: '2026-12-19T05:00:00Z',
		clientModifiedAt: '2026-12-19T04:05:06Z',
		clientVersion: 1,
		ideName: 'VSCode',
		ideVersion: '1.151.0',
		deleted: false,
		...overrides,
	};
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((resolvePromise) => {
		resolve = resolvePromise;
	});
	return { promise, resolve };
}

function createFakeState(
	events: string[],
	initial: Partial<{ cursorResetPending: boolean; pendingReplay: PendingReplay }> = {},
) {
	let cursorResetPending = initial.cursorResetPending ?? false;
	let pendingReplay: PendingReplay | undefined = initial.pendingReplay;
	return {
		get cursorResetPending(): boolean {
			return cursorResetPending;
		},
		async setCursorResetPending(value: boolean): Promise<void> {
			events.push(`state:cursorResetPending:${String(value)}`);
			cursorResetPending = value;
		},
		get pendingReplay(): PendingReplay | undefined {
			return pendingReplay;
		},
		async setPendingReplay(value: PendingReplay | undefined): Promise<void> {
			events.push(`state:pendingReplay:${value === undefined ? 'clear' : String(value.fromChangeId)}`);
			pendingReplay = value;
		},
	};
}

interface FakeStorage {
	readonly records: Map<string, CodingSessionRecord>;
	readonly cursors: Array<{ userId: string; deviceId: string; changeId: number; updatedAt: string }>;
	readonly cursorWrites: Array<{
		ownerUserId: string;
		deviceId: string;
		changeId: number;
		updatedAt: string;
		overwrite: boolean;
	}>;
	readonly markSyncCalls: Array<{ rows: SyncedMarkRow[]; owner: BoundOwnerScope; syncedAt: string }>;
	readonly pushAtWrites: Array<{ ownerUserId: string; deviceId: string; updatedAt: string }>;
	readonly lastSyncWrites: Array<{ ownerUserId: string; deviceId: string; updatedAt: string }>;
	readonly upsertBatches: number[];
	readonly behavior: { upsertError?: unknown };
	putRecord(record: CodingSessionRecord): void;
	putCursor(userId: string, deviceId: string, changeId: number): void;
	getPullCursor(deviceId: string, userId?: string): Promise<number>;
	setPullCursor(
		ownerUserId: string,
		deviceId: string,
		changeId: number,
		updatedAt: string,
		overwrite?: boolean,
	): Promise<void>;
	findBySessionUuids(sessionUuids: readonly string[]): Promise<readonly CodingSessionRecord[]>;
	upsertSyncedSessions(
		records: readonly SyncedSessionInput[],
		ownerUserId: string,
	): Promise<{ applied: number; skipped: number }>;
	markDeleted(sessionUuid: string, owner: BoundOwnerScope): Promise<boolean>;
	listDirty(owner: OwnerScope): Promise<readonly CodingSessionRecord[]>;
	markSyncedIfUnchanged(
		rows: readonly SyncedMarkRow[],
		owner: BoundOwnerScope,
		syncedAt: string,
	): Promise<number>;
	setPushAt(ownerUserId: string, deviceId: string, updatedAt: string): Promise<void>;
	setLastSyncAt(ownerUserId: string, deviceId: string, updatedAt: string): Promise<void>;
	getOrCreateInstallationId(): Promise<string>;
}

function createFakeStorage(installationId: string, events: string[]): FakeStorage {
	const records = new Map<string, CodingSessionRecord>();
	const cursors: FakeStorage['cursors'] = [];
	const cursorWrites: FakeStorage['cursorWrites'] = [];
	const markSyncCalls: FakeStorage['markSyncCalls'] = [];
	const pushAtWrites: FakeStorage['pushAtWrites'] = [];
	const lastSyncWrites: FakeStorage['lastSyncWrites'] = [];
	const upsertBatches: number[] = [];
	const behavior: FakeStorage['behavior'] = {};
	const belongsToOwner = (record: CodingSessionRecord, owner: OwnerScope): boolean =>
		owner.kind !== 'bound' ||
		record.ownerUserId === null ||
		record.ownerUserId === owner.userId;

	const storage: FakeStorage = {
		records,
		cursors,
		cursorWrites,
		markSyncCalls,
		pushAtWrites,
		lastSyncWrites,
		upsertBatches,
		behavior,
		putRecord(record) {
			records.set(record.sessionUuid, { ...record });
		},
		putCursor(userId, deviceId, changeId) {
			cursors.push({ userId, deviceId, changeId, updatedAt: '2026-12-19T00:00:00' });
		},
		async getPullCursor(deviceId, userId) {
			const matching = cursors.filter(
				(row) => row.deviceId === deviceId && (userId === undefined || row.userId === userId),
			);
			if (matching.length === 0) {
				return 0;
			}
			return Math.max(...matching.map((row) => row.changeId));
		},
		async setPullCursor(ownerUserId, deviceId, changeId, updatedAt, overwrite = false) {
			events.push(`cursor:set:${ownerUserId}:${deviceId}:${changeId}:${overwrite ? 'overwrite' : 'merge'}`);
			cursorWrites.push({ ownerUserId, deviceId, changeId, updatedAt, overwrite });
			if (overwrite) {
				for (let index = cursors.length - 1; index >= 0; index -= 1) {
					if (cursors[index].deviceId === deviceId) {
						cursors.splice(index, 1);
					}
				}
				cursors.push({ userId: ownerUserId, deviceId, changeId, updatedAt });
				return;
			}
			const existing = cursors.find(
				(row) => row.userId === ownerUserId && row.deviceId === deviceId,
			);
			if (existing === undefined) {
				cursors.push({ userId: ownerUserId, deviceId, changeId, updatedAt });
			} else {
				existing.changeId = Math.max(existing.changeId, changeId);
				existing.updatedAt = updatedAt;
			}
		},
		async findBySessionUuids(sessionUuids) {
			return sessionUuids.flatMap((sessionUuid) => {
				const record = records.get(sessionUuid);
				return record === undefined ? [] : [{ ...record }];
			});
		},
		async upsertSyncedSessions(inputs, ownerUserId) {
			if (behavior.upsertError !== undefined) {
				throw behavior.upsertError;
			}
			upsertBatches.push(inputs.length);
			let applied = 0;
			let skipped = 0;
			for (const input of inputs) {
				const existing = records.get(input.sessionUuid);
				if (existing !== undefined) {
					if (
						!existing.isSynced ||
						(existing.ownerUserId !== null && existing.ownerUserId !== ownerUserId)
					) {
						skipped += 1;
						continue;
					}
					records.set(input.sessionUuid, {
						...existing,
						projectName: input.projectName,
						language: input.language,
						ideName: input.ideName,
						ideVersion: input.ideVersion ?? null,
						startTime: input.startTime,
						endTime: input.endTime,
						lastModified: input.lastModified,
						syncedAt: input.syncedAt,
						syncVersion: input.syncVersion,
						isSynced: true,
						isDeleted: false,
						ownerUserId,
					});
					applied += 1;
				} else {
					records.set(input.sessionUuid, {
						sessionUuid: input.sessionUuid,
						userId: '',
						projectName: input.projectName,
						language: input.language,
						platform: input.platform,
						ideName: input.ideName,
						ideVersion: input.ideVersion ?? null,
						startTime: input.startTime,
						endTime: input.endTime,
						lastModified: input.lastModified,
						isDeleted: false,
						isSynced: true,
						syncedAt: input.syncedAt,
						syncVersion: input.syncVersion,
						ownerUserId,
					});
					applied += 1;
				}
			}
			return { applied, skipped };
		},
		async markDeleted(sessionUuid, owner) {
			const existing = records.get(sessionUuid);
			if (
				existing === undefined ||
				existing.isDeleted ||
				!existing.isSynced ||
				(existing.ownerUserId !== null && existing.ownerUserId !== owner.userId)
			) {
				return false;
			}
			records.set(sessionUuid, { ...existing, isDeleted: true });
			return true;
		},
		async listDirty(owner) {
			events.push('listDirty');
			return [...records.values()]
				.filter((record) => !record.isDeleted && !record.isSynced && belongsToOwner(record, owner))
				.sort((left, right) => {
					const byModified = left.lastModified.localeCompare(right.lastModified);
					return byModified !== 0 ? byModified : left.sessionUuid.localeCompare(right.sessionUuid);
				})
				.map((record) => ({ ...record }));
		},
		async markSyncedIfUnchanged(rows, owner, syncedAt) {
			events.push(`markSynced:${rows.length}`);
			markSyncCalls.push({ rows: rows.map((row) => ({ ...row })), owner, syncedAt });
			let count = 0;
			for (const row of rows) {
				const existing = records.get(row.sessionUuid);
				if (existing === undefined || existing.isDeleted || !belongsToOwner(existing, owner)) {
					continue;
				}
				if (
					existing.syncVersion !== row.syncVersion ||
					existing.lastModified !== row.lastModified
				) {
					continue;
				}
				records.set(row.sessionUuid, {
					...existing,
					isSynced: true,
					syncedAt,
					ownerUserId: owner.userId,
				});
				count += 1;
			}
			return count;
		},
		async setPushAt(ownerUserId, deviceId, updatedAt) {
			events.push(`pushAt:${ownerUserId}:${deviceId}`);
			pushAtWrites.push({ ownerUserId, deviceId, updatedAt });
		},
		async setLastSyncAt(ownerUserId, deviceId, updatedAt) {
			events.push(`lastSync:${ownerUserId}:${deviceId}`);
			lastSyncWrites.push({ ownerUserId, deviceId, updatedAt });
		},
		async getOrCreateInstallationId() {
			return installationId;
		},
	};
	return storage;
}

interface FakeApiState {
	readonly api: SyncApi;
	readonly pullCalls: Array<{ apiKey: string; request: SyncPullRequest }>;
	readonly pushCalls: Array<{ apiKey: string; request: SyncPushRequest }>;
	readonly registerCalls: RegisterDeviceRequest[];
	setPullHandler(handler: (request: SyncPullRequest) => SyncPullResponse | Promise<SyncPullResponse>): void;
	setPushHandler(handler: (request: SyncPushRequest) => SyncPushResponse | Promise<SyncPushResponse>): void;
}

function createFakeApi(): FakeApiState {
	const pullCalls: FakeApiState['pullCalls'] = [];
	const pushCalls: FakeApiState['pushCalls'] = [];
	const registerCalls: RegisterDeviceRequest[] = [];
	let pullHandler = (request: SyncPullRequest): SyncPullResponse | Promise<SyncPullResponse> => ({
		changes: [],
		nextCursor: request.lastPulledChangeId,
		hasMore: false,
	});
	let pushHandler = (_request: SyncPushRequest): SyncPushResponse | Promise<SyncPushResponse> => ({
		nextCursor: 987654,
	});
	const api: SyncApi = {
		async getCurrentUser() {
			return { id: OWNER };
		},
		async registerDevice(_apiKey, request) {
			registerCalls.push(request);
			return { id: request.deviceId };
		},
		async pull(apiKey, request) {
			pullCalls.push({ apiKey, request });
			return await pullHandler(request);
		},
		async push(apiKey, request) {
			pushCalls.push({ apiKey, request });
			return await pushHandler(request);
		},
	};
	return {
		api,
		pullCalls,
		pushCalls,
		registerCalls,
		setPullHandler(handler) {
			pullHandler = handler;
		},
		setPushHandler(handler) {
			pushHandler = handler;
		},
	};
}

interface FakeBindingOptions {
	bound: boolean;
	serverUserId: string | undefined;
	beforeOperationError?: unknown;
	deviceRecovery?: boolean;
	deviceId?: string;
	statusError?: unknown;
	recordFailureError?: unknown;
	clearFailureError?: unknown;
}

interface FakeBindingState {
	statusCalls: number;
	recoveryCalls: number;
	recordFailureCalls: number;
	clearFailureCalls: number;
	recordFailures: AppError[];
}

function createFakeBinding(
	overrides: Partial<FakeBindingOptions>,
	api: SyncApi,
): { binding: SyncCoordinatorBinding; state: FakeBindingState } {
	const config: FakeBindingOptions = { bound: true, serverUserId: OWNER, ...overrides };
	const state: FakeBindingState = {
		statusCalls: 0,
		recoveryCalls: 0,
		recordFailureCalls: 0,
		clearFailureCalls: 0,
		recordFailures: [],
	};
	const binding: SyncCoordinatorBinding = {
		async getStatus() {
			state.statusCalls += 1;
			if (config.statusError !== undefined) {
				throw config.statusError;
			}
			return {
				bound: config.bound,
				...(config.serverUserId === undefined ? {} : { serverUserId: config.serverUserId }),
			};
		},
		async withDeviceRecovery(operation) {
			state.recoveryCalls += 1;
			if (config.beforeOperationError !== undefined) {
				throw config.beforeOperationError;
			}
			if (config.deviceRecovery === true) {
				const deviceId = config.deviceId ?? DEVICE;
				return await withDeviceRecovery(
					() => operation(API_KEY, api),
					async () => {
						await api.registerDevice(API_KEY, {
							deviceId,
							deviceName: 'synthetic-host',
							platform: 'macOS',
							ideName: 'VSCode',
							ideVersion: '1.151.0',
							appVersion: '0.8.0',
						});
					},
				);
			}
			return await operation(API_KEY, api);
		},
		async recordFailure(error) {
			state.recordFailureCalls += 1;
			state.recordFailures.push(error);
			if (config.recordFailureError !== undefined) {
				throw config.recordFailureError;
			}
		},
		async clearFailure() {
			state.clearFailureCalls += 1;
			if (config.clearFailureError !== undefined) {
				throw config.clearFailureError;
			}
		},
	};
	return { binding, state };
}

interface HarnessOptions {
	settings?: Partial<SyncRunSettings>;
	binding?: Partial<FakeBindingOptions>;
	state?: Partial<{ cursorResetPending: boolean; pendingReplay: PendingReplay }>;
	serverUrl?: string;
	installationId?: string;
}

function makeHarness(options: HarnessOptions = {}) {
	const events: string[] = [];
	const storage = createFakeStorage(options.installationId ?? DEVICE, events);
	const state = createFakeState(events, options.state ?? {});
	const api = createFakeApi();
	const bindingBundle = createFakeBinding(options.binding ?? {}, api.api);
	let settings: SyncRunSettings = { syncEnabled: true, syncIntervalMinutes: 5, ...options.settings };
	let serverUrl = options.serverUrl ?? SERVER_URL;
	let nowMs = NOW.getTime();
	const logs = {
		warns: [] as Array<{ message: string; detail?: unknown }>,
		infos: [] as string[],
		debugs: [] as string[],
	};
	const coordinator: SyncCoordinator = createSyncCoordinator({
		getSettings: () => settings,
		getServerUrl: () => serverUrl,
		binding: bindingBundle.binding,
		state,
		storage,
		platform: 'macOS',
		ideName: 'VSCode',
		ideVersion: '1.151.0',
		now: () => new Date(nowMs),
		logger: {
			debug(message) {
				logs.debugs.push(message);
			},
			warn(message, detail) {
				logs.warns.push(detail === undefined ? { message } : { message, detail });
			},
			info(message) {
				logs.infos.push(message);
			},
		},
	});
	return {
		coordinator,
		storage,
		state,
		api,
		binding: bindingBundle.binding,
		bindingState: bindingBundle.state,
		logs,
		events,
		setSettings(next: Partial<SyncRunSettings>) {
			settings = { ...settings, ...next };
		},
		setServerUrl(next: string) {
			serverUrl = next;
		},
		setNow(next: Date) {
			nowMs = next.getTime();
		},
		advance(ms: number) {
			nowMs += ms;
		},
	};
}

suite('Sync coordinator', () => {
	test('should skip disabled and unbound runs without touching storage or binding operations', async () => {
		const disabled = makeHarness({ settings: { syncEnabled: false } });
		assert.deepStrictEqual(await disabled.coordinator.syncOnce(), {
			outcome: 'skipped',
			reason: 'disabled',
		});
		assert.strictEqual(disabled.bindingState.statusCalls, 0);
		assert.strictEqual(disabled.storage.cursorWrites.length, 0);
		assert.strictEqual(disabled.api.pullCalls.length, 0);
		assert.strictEqual(disabled.api.pushCalls.length, 0);
		assert.deepStrictEqual(disabled.logs.debugs, []);
		assert.deepStrictEqual(disabled.logs.infos, []);

		const unbound = makeHarness({ binding: { bound: false } });
		assert.deepStrictEqual(await unbound.coordinator.syncOnce(), {
			outcome: 'skipped',
			reason: 'unbound',
		});
		assert.strictEqual(unbound.bindingState.recoveryCalls, 0);
		assert.strictEqual(unbound.bindingState.recordFailureCalls, 0);
		assert.strictEqual(unbound.api.pullCalls.length, 0);
		assert.strictEqual(unbound.api.pushCalls.length, 0);
		assert.deepStrictEqual(unbound.logs.debugs, []);
		assert.deepStrictEqual(unbound.logs.infos, []);
	});

	test('should log round start, pull page, push batch and completion counts', async () => {
		const harness = makeHarness();
		harness.storage.putRecord(baseRecord({ sessionUuid: SESSION_B }));
		assert.deepStrictEqual(await harness.coordinator.syncOnce(), { outcome: 'completed' });
		assert.deepStrictEqual(harness.logs.debugs, [
			'Sync round started.',
			'Pull page applied (changes=0, applied=0, skipped=0, cursor=0).',
			'Push batch sent (sessions=1).',
			'Push batch completed (sessions=1, marked=1).',
			'Pull page applied (changes=0, applied=0, skipped=0, cursor=0).',
		]);
		assert.deepStrictEqual(harness.logs.infos, ['Sync round completed.']);
		assert.deepStrictEqual(harness.logs.warns, []);

		const pulled = makeHarness({ state: { cursorResetPending: true } });
		pulled.api.setPullHandler(() => ({
			changes: [syncChange()],
			nextCursor: 1,
			hasMore: false,
		}));
		assert.deepStrictEqual(await pulled.coordinator.syncOnce(), { outcome: 'completed' });
		assert.ok(
			pulled.logs.debugs.includes('Pull page applied (changes=1, applied=1, skipped=0, cursor=1).'),
		);
	});

	test('should log a safe terminal failure tag without sensitive data', async () => {
		const harness = makeHarness();
		harness.api.setPullHandler(() => {
			throw new AppError({
				code: 'SYNC_SERVER',
				message: `raw ${SERVER_URL} ${API_KEY} /tmp/private/path`,
				traceId: 'trace-abc123',
			});
		});
		const result = await harness.coordinator.syncOnce();
		assert.strictEqual(result.outcome, 'failed');
		assert.deepStrictEqual(harness.logs.debugs, ['Sync round started.']);
		assert.deepStrictEqual(harness.logs.infos, []);
		assert.deepStrictEqual(harness.logs.warns, [
			{ message: 'Sync failed.', detail: 'SYNC_SERVER traceId=trace-abc123' },
		]);
		const logText = JSON.stringify(harness.logs);
		assert.ok(!logText.includes(SERVER_URL));
		assert.ok(!logText.includes(API_KEY));
		assert.ok(!logText.includes('/tmp/private'));
	});

	test('should fail and record SYNC_NOT_CONFIGURED when bound status has no server user id', async () => {
		const harness = makeHarness({ binding: { bound: true, serverUserId: undefined } });
		const result = await harness.coordinator.syncOnce();
		assert.strictEqual(result.outcome, 'failed');
		if (result.outcome === 'failed') {
			assert.strictEqual(result.error.code, 'SYNC_NOT_CONFIGURED');
		}
		assert.deepStrictEqual(
			harness.bindingState.recordFailures.map((error) => error.code),
			['SYNC_NOT_CONFIGURED'],
		);
		assert.strictEqual(harness.bindingState.clearFailureCalls, 0);
	});

	test('should skip a concurrent run as busy and reset single-flight afterwards', async () => {
		const harness = makeHarness();
		const pending = deferred<SyncPullResponse>();
		harness.api.setPullHandler(() => pending.promise);
		const first = harness.coordinator.syncOnce();
		const second = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(second, { outcome: 'skipped', reason: 'busy' });
		pending.resolve({ changes: [], nextCursor: 0, hasMore: false });
		assert.deepStrictEqual(await first, { outcome: 'completed' });
		assert.deepStrictEqual(await harness.coordinator.syncOnce(), { outcome: 'completed' });
		assert.strictEqual(harness.bindingState.recordFailureCalls, 0);
	});

	test('should skip gate-busy runs without recording failure but fail other pre-callback config errors', async () => {
		const busy = makeHarness({
			binding: {
				beforeOperationError: new AppError({
					code: 'CONFIG_INVALID',
					message: SYNC_BINDING_BUSY_MESSAGE,
				}),
			},
		});
		assert.deepStrictEqual(await busy.coordinator.syncOnce(), {
			outcome: 'skipped',
			reason: 'busy',
		});
		assert.strictEqual(busy.bindingState.recordFailureCalls, 0);
		assert.strictEqual(busy.bindingState.clearFailureCalls, 0);

		const invalid = makeHarness({
			binding: {
				beforeOperationError: new AppError({
					code: 'CONFIG_INVALID',
					message: 'The sync server URL is invalid.',
				}),
			},
		});
		const result = await invalid.coordinator.syncOnce();
		assert.strictEqual(result.outcome, 'failed');
		if (result.outcome === 'failed') {
			assert.strictEqual(result.error.code, 'CONFIG_INVALID');
		}
		assert.deepStrictEqual(
			invalid.bindingState.recordFailures.map((error) => error.code),
			['CONFIG_INVALID'],
		);
		assert.strictEqual(invalid.bindingState.clearFailureCalls, 0);
	});

	test('should run pull, push and converge pull then record last sync', async () => {
		const harness = makeHarness();
		harness.storage.putRecord(baseRecord({ sessionUuid: SESSION_A, projectName: 'local-project' }));
		harness.api.setPullHandler((request) => {
			if (request.lastPulledChangeId === 0) {
				return {
					changes: [
						syncChange({ changeId: 3, sessionUuid: SESSION_C, projectName: 'pulled-project' }),
					],
					nextCursor: 3,
					hasMore: false,
				};
			}
			return { changes: [], nextCursor: request.lastPulledChangeId, hasMore: false };
		});
		const result = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(result, { outcome: 'completed' });
		assert.strictEqual(harness.api.pullCalls.length, 2);
		assert.strictEqual(harness.api.pushCalls.length, 1);
		assert.deepStrictEqual(harness.api.pullCalls[0].request, {
			deviceId: DEVICE,
			lastPulledChangeId: 0,
			replayFromChangeId: 0,
		});
		assert.strictEqual(harness.api.pullCalls[0].apiKey, API_KEY);
		assert.deepStrictEqual(harness.api.pullCalls[1].request, {
			deviceId: DEVICE,
			lastPulledChangeId: 3,
			replayFromChangeId: 3,
		});
		assert.strictEqual(harness.api.pushCalls[0].apiKey, API_KEY);
		assert.strictEqual(harness.api.pushCalls[0].request.deviceId, DEVICE);
		assert.strictEqual(harness.api.pushCalls[0].request.sessions.length, 1);
		assert.strictEqual(harness.api.pushCalls[0].request.sessions[0].sessionUuid, SESSION_A);
		assert.strictEqual(harness.storage.records.get(SESSION_A)?.isSynced, true);
		assert.strictEqual(harness.storage.records.get(SESSION_A)?.ownerUserId, OWNER);
		assert.strictEqual(harness.storage.records.get(SESSION_C)?.projectName, 'pulled-project');
		assert.strictEqual(harness.storage.markSyncCalls.length, 1);
		assert.strictEqual(harness.storage.pushAtWrites.length, 1);
		assert.strictEqual(harness.storage.pushAtWrites[0].ownerUserId, OWNER);
		assert.strictEqual(harness.storage.pushAtWrites[0].deviceId, DEVICE);
		assert.strictEqual(harness.storage.lastSyncWrites.length, 1);
		assert.strictEqual(harness.storage.lastSyncWrites[0].ownerUserId, OWNER);
		assert.strictEqual(harness.storage.lastSyncWrites[0].deviceId, DEVICE);
		assert.strictEqual(await harness.storage.getPullCursor(DEVICE, OWNER), 3);
		assert.strictEqual(harness.bindingState.clearFailureCalls, 1);
		assert.strictEqual(harness.bindingState.recordFailureCalls, 0);
	});

	test('should loop pull pages and sort a copy of changes by change id before applying', async () => {
		const harness = makeHarness();
		const unsorted: SyncChange[] = [
			syncChange({
				changeId: 2,
				sessionUuid: SESSION_A,
				op: 'DELETE',
				deleted: true,
			}),
			syncChange({
				changeId: 1,
				sessionUuid: SESSION_A,
				op: 'UPSERT',
				deleted: false,
				projectName: 'older',
			}),
		];
		const originalOrder = unsorted.map((change) => change.changeId);
		harness.api.setPullHandler((request) => {
			if (request.lastPulledChangeId === 0) {
				return { changes: unsorted, nextCursor: 2, hasMore: true };
			}
			return { changes: [], nextCursor: request.lastPulledChangeId, hasMore: false };
		});
		const result = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(result, { outcome: 'completed' });
		assert.deepStrictEqual(
			unsorted.map((change) => change.changeId),
			originalOrder,
		);
		assert.strictEqual(harness.storage.records.get(SESSION_A)?.isDeleted, true);
		assert.strictEqual(harness.api.pullCalls[0].request.lastPulledChangeId, 0);
		assert.strictEqual(harness.api.pullCalls[0].request.replayFromChangeId, 0);
		assert.strictEqual(harness.api.pullCalls[1].request.lastPulledChangeId, 2);
		assert.strictEqual(harness.api.pullCalls[1].request.replayFromChangeId, 2);
		assert.strictEqual(harness.storage.cursorWrites[0].changeId, 2);
	});

	test('should reject a non-advancing page before applying or persisting the cursor', async () => {
		const harness = makeHarness();
		harness.api.setPullHandler(() => ({
			changes: [syncChange({ changeId: 1, sessionUuid: SESSION_A })],
			nextCursor: 0,
			hasMore: true,
		}));
		const result = await harness.coordinator.syncOnce();
		assert.strictEqual(result.outcome, 'failed');
		if (result.outcome === 'failed') {
			assert.strictEqual(result.error.code, 'SYNC_SERVER');
		}
		assert.strictEqual(harness.storage.records.size, 0);
		assert.strictEqual(harness.storage.upsertBatches.length, 0);
		assert.strictEqual(harness.storage.cursorWrites.length, 0);
		assert.strictEqual(harness.storage.markSyncCalls.length, 0);
		assert.deepStrictEqual(
			harness.bindingState.recordFailures.map((error) => error.code),
			['SYNC_SERVER'],
		);
	});

	test('should keep the old cursor and replay the page when apply fails', async () => {
		const harness = makeHarness();
		harness.api.setPullHandler((request) => {
			if (request.lastPulledChangeId === 0) {
				return {
					changes: [
						syncChange({ changeId: 4, sessionUuid: SESSION_A, projectName: 'retried' }),
					],
					nextCursor: 4,
					hasMore: false,
				};
			}
			return { changes: [], nextCursor: request.lastPulledChangeId, hasMore: false };
		});
		harness.storage.behavior.upsertError = new AppError({
			code: 'DATABASE_ERROR',
			message: 'write blocked',
		});
		const first = await harness.coordinator.syncOnce();
		assert.strictEqual(first.outcome, 'failed');
		if (first.outcome === 'failed') {
			assert.strictEqual(first.error.code, 'DATABASE_ERROR');
		}
		assert.strictEqual(harness.storage.cursorWrites.length, 0);
		assert.strictEqual(harness.storage.records.has(SESSION_A), false);
		harness.storage.behavior.upsertError = undefined;
		const second = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(second, { outcome: 'completed' });
		assert.strictEqual(harness.storage.records.get(SESSION_A)?.projectName, 'retried');
		const zeroCursorRequests = harness.api.pullCalls
			.map((call) => call.request)
			.filter((request) => request.lastPulledChangeId === 0);
		assert.strictEqual(zeroCursorRequests.length, 2);
		for (const request of zeroCursorRequests) {
			assert.strictEqual(request.replayFromChangeId, 0);
		}
	});

	test('should downgrade replay on 400, suspend it for 60 minutes and probe hourly', async () => {
		const harness = makeHarness();
		harness.api.setPullHandler((request) => {
			if ('replayFromChangeId' in request) {
				throw new SyncHttpError({ code: 'SYNC_SERVER', httpStatus: 400, traceId: 'trace-replay' });
			}
			return { changes: [], nextCursor: request.lastPulledChangeId, hasMore: false };
		});
		const first = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(first, { outcome: 'completed' });
		assert.strictEqual(harness.api.pullCalls.length, 3);
		assert.strictEqual(harness.api.pullCalls[0].request.replayFromChangeId, 0);
		assert.strictEqual('replayFromChangeId' in harness.api.pullCalls[1].request, false);
		assert.strictEqual('replayFromChangeId' in harness.api.pullCalls[2].request, false);
		assert.ok(harness.logs.infos.length > 0);
		assert.ok(!JSON.stringify(harness.logs).includes(SERVER_URL));

		harness.api.setPullHandler((request) => ({
			changes: [],
			nextCursor: request.lastPulledChangeId,
			hasMore: false,
		}));
		harness.advance(REPLAY_PROBE_INTERVAL_MS - 1);
		assert.deepStrictEqual(await harness.coordinator.syncOnce(), { outcome: 'completed' });
		for (const call of harness.api.pullCalls.slice(3)) {
			assert.strictEqual('replayFromChangeId' in call.request, false);
		}

		harness.advance(1);
		const probeStart = harness.api.pullCalls.length;
		assert.deepStrictEqual(await harness.coordinator.syncOnce(), { outcome: 'completed' });
		assert.strictEqual(harness.api.pullCalls[probeStart].request.lastPulledChangeId, 0);
		assert.strictEqual(harness.api.pullCalls[probeStart].request.replayFromChangeId, 0);
	});

	test('should key replay suspension by the trimmed server URL', async () => {
		const harness = makeHarness({ serverUrl: `  ${SERVER_URL}  ` });
		harness.api.setPullHandler((request) => {
			if ('replayFromChangeId' in request) {
				throw new SyncHttpError({ code: 'SYNC_SERVER', httpStatus: 400 });
			}
			return { changes: [], nextCursor: request.lastPulledChangeId, hasMore: false };
		});
		assert.deepStrictEqual(await harness.coordinator.syncOnce(), { outcome: 'completed' });

		harness.setServerUrl(SERVER_URL);
		harness.api.setPullHandler((request) => ({
			changes: [],
			nextCursor: request.lastPulledChangeId,
			hasMore: false,
		}));
		harness.advance(1000);
		const before = harness.api.pullCalls.length;
		assert.deepStrictEqual(await harness.coordinator.syncOnce(), { outcome: 'completed' });
		assert.strictEqual('replayFromChangeId' in harness.api.pullCalls[before].request, false);

		harness.setServerUrl('https://other.example.test/ctt-server');
		const otherStart = harness.api.pullCalls.length;
		assert.deepStrictEqual(await harness.coordinator.syncOnce(), { outcome: 'completed' });
		assert.strictEqual(harness.api.pullCalls[otherStart].request.replayFromChangeId, 0);
	});

	test('should classify a 400 that survives the plain retry as SYNC_REQUEST_REJECTED with traceId', async () => {
		const harness = makeHarness();
		harness.api.setPullHandler(() => {
			throw new SyncHttpError({ code: 'SYNC_SERVER', httpStatus: 400, traceId: 'trace-both-400' });
		});
		const result = await harness.coordinator.syncOnce();
		assert.strictEqual(result.outcome, 'failed');
		if (result.outcome === 'failed') {
			assert.strictEqual(result.error.code, 'SYNC_REQUEST_REJECTED');
			assert.strictEqual(result.error.traceId, 'trace-both-400');
			assert.strictEqual(
				result.error.message,
				'The sync server rejected the sync request.',
			);
		}
		assert.strictEqual(harness.api.pullCalls.length, 2);
		assert.strictEqual(harness.storage.cursorWrites.length, 0);
		assert.deepStrictEqual(
			harness.bindingState.recordFailures.map((error) => ({
				code: error.code,
				traceId: error.traceId,
			})),
			[{ code: 'SYNC_REQUEST_REJECTED', traceId: 'trace-both-400' }],
		);
		assert.strictEqual(harness.bindingState.clearFailureCalls, 0);
	});

	test('should classify a push 400 as SYNC_REQUEST_REJECTED and keep the row dirty', async () => {
		const harness = makeHarness();
		harness.storage.putRecord(baseRecord({ sessionUuid: SESSION_A }));
		harness.api.setPushHandler(() => {
			throw new SyncHttpError({ code: 'SYNC_SERVER', httpStatus: 400, traceId: 'trace-push-400' });
		});
		const result = await harness.coordinator.syncOnce();
		assert.strictEqual(result.outcome, 'failed');
		if (result.outcome === 'failed') {
			assert.strictEqual(result.error.code, 'SYNC_REQUEST_REJECTED');
			assert.strictEqual(result.error.traceId, 'trace-push-400');
		}
		assert.strictEqual(harness.api.pullCalls.length, 1);
		assert.strictEqual(harness.api.pushCalls.length, 1);
		assert.strictEqual(harness.storage.records.get(SESSION_A)?.isSynced, false);
		assert.strictEqual(harness.storage.lastSyncWrites.length, 0);
		assert.strictEqual(harness.bindingState.recordFailures[0]?.code, 'SYNC_REQUEST_REJECTED');
	});

	test('should preserve terminal auth errors and rate-limit retryAfterMs', async () => {
		for (const error of [
			new SyncHttpError({ code: 'SYNC_AUTH_FAILED', httpStatus: 401 }),
			new SyncHttpError({ code: 'SYNC_RATE_LIMITED', httpStatus: 429, retryAfterMs: 123456 }),
		]) {
			const harness = makeHarness();
			harness.api.setPullHandler(() => {
				throw error;
			});
			const result = await harness.coordinator.syncOnce();
			assert.strictEqual(result.outcome, 'failed');
			if (result.outcome === 'failed') {
				assert.strictEqual(result.error.code, error.code);
				assert.strictEqual(result.error.retryAfterMs, error.retryAfterMs);
			}
			assert.strictEqual(harness.api.pullCalls.length, 1);
			assert.strictEqual(harness.bindingState.recordFailures[0]?.code, error.code);
			assert.strictEqual(harness.storage.cursorWrites.length, 0);
		}
	});

	test('should recover a device once by re-registering the same id and retrying the round', async () => {
		const harness = makeHarness({ binding: { deviceRecovery: true, deviceId: DEVICE } });
		let pullAttempts = 0;
		harness.api.setPullHandler((request) => {
			pullAttempts += 1;
			if (pullAttempts === 1) {
				throw new SyncHttpError({
					code: 'SYNC_SERVER',
					httpStatus: 404,
					serverCode: 'COMMON_002',
				});
			}
			return { changes: [], nextCursor: request.lastPulledChangeId, hasMore: false };
		});
		const result = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(result, { outcome: 'completed' });
		assert.strictEqual(harness.bindingState.recoveryCalls, 1);
		assert.deepStrictEqual(
			harness.api.registerCalls.map((request) => request.deviceId),
			[DEVICE],
		);
		assert.strictEqual(harness.api.pullCalls.length, 3);
		assert.strictEqual(harness.bindingState.recordFailureCalls, 0);
	});

	test('should store exclusive position N-1 on dirty skip and replay change N into convergence', async () => {
		const harness = makeHarness();
		harness.storage.putRecord(
			baseRecord({
				sessionUuid: SESSION_A,
				projectName: 'local-edit',
				isSynced: false,
				lastModified: '2026-12-19T04:00:00',
			}),
		);
		const skippedChange = syncChange({
			changeId: 5,
			sessionUuid: SESSION_A,
			projectName: 'server-winning',
		});
		harness.api.setPullHandler(exclusivePullHandler([skippedChange], 5));
		const result = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(result, { outcome: 'completed' });
		assert.strictEqual(harness.state.pendingReplay, undefined);
		assert.strictEqual(harness.storage.records.get(SESSION_A)?.projectName, 'server-winning');
		assert.strictEqual(harness.storage.records.get(SESSION_A)?.isSynced, true);
		assert.strictEqual(harness.api.pullCalls.length, 2);
		assert.deepStrictEqual(harness.api.pullCalls[0].request, {
			deviceId: DEVICE,
			lastPulledChangeId: 0,
			replayFromChangeId: 0,
		});
		assert.deepStrictEqual(harness.api.pullCalls[1].request, {
			deviceId: DEVICE,
			lastPulledChangeId: 4,
			replayFromChangeId: 4,
		});
		const markerIndex = harness.events.indexOf('state:pendingReplay:4');
		const firstCursorIndex = harness.events.findIndex((event) => event.startsWith('cursor:set:'));
		assert.ok(markerIndex >= 0);
		assert.ok(firstCursorIndex > markerIndex);
		assert.ok(!harness.events.includes('state:pendingReplay:5'));
		assert.ok(harness.events.includes('state:pendingReplay:clear'));
		assert.strictEqual(harness.api.pushCalls.length, 1);
		assert.strictEqual(
			harness.api.pushCalls[0].request.sessions[0].projectName,
			'local-edit',
		);
	});

	test('should honor and clear an existing pendingReplay marker when the pass has no dirty skips', async () => {
		const harness = makeHarness({
			state: {
				pendingReplay: { userId: OWNER, deviceId: DEVICE, fromChangeId: 4 },
			},
		});
		harness.storage.putCursor(OWNER, DEVICE, 9);
		const result = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(result, { outcome: 'completed' });
		assert.deepStrictEqual(harness.api.pullCalls[0].request, {
			deviceId: DEVICE,
			lastPulledChangeId: 4,
			replayFromChangeId: 4,
		});
		assert.deepStrictEqual(harness.api.pullCalls[1].request, {
			deviceId: DEVICE,
			lastPulledChangeId: 9,
			replayFromChangeId: 9,
		});
		assert.strictEqual(harness.state.pendingReplay, undefined);
	});

	test('should keep the minimum pendingReplay position across pages and passes', async () => {
		const harness = makeHarness({
			state: {
				pendingReplay: { userId: OWNER, deviceId: DEVICE, fromChangeId: 10 },
			},
		});
		harness.storage.putCursor(OWNER, DEVICE, 20);
		harness.storage.putRecord(baseRecord({ sessionUuid: SESSION_A, projectName: 'local-edit' }));
		const serverChange = syncChange({
			changeId: 12,
			sessionUuid: SESSION_A,
			projectName: 'server-winning',
		});
		harness.api.setPullHandler(exclusivePullHandler([serverChange], 20));
		const result = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(result, { outcome: 'completed' });
		assert.ok(harness.events.includes('state:pendingReplay:10'));
		assert.ok(!harness.events.includes('state:pendingReplay:11'));
		assert.ok(!harness.events.includes('state:pendingReplay:12'));
		assert.strictEqual(harness.state.pendingReplay, undefined);
		assert.strictEqual(harness.storage.records.get(SESSION_A)?.projectName, 'server-winning');
	});

	test('should clear a pass-start marker when a replayed duplicate delete has no dirty skip', async () => {
		const harness = makeHarness({
			state: {
				pendingReplay: { userId: OWNER, deviceId: DEVICE, fromChangeId: 4 },
			},
		});
		harness.storage.putCursor(OWNER, DEVICE, 4);
		harness.storage.putRecord(
			baseRecord({
				sessionUuid: SESSION_A,
				projectName: 'tombstoned',
				isSynced: true,
				isDeleted: true,
			}),
		);
		harness.api.setPullHandler(
			exclusivePullHandler(
				[
					syncChange({
						changeId: 5,
						sessionUuid: SESSION_A,
						op: 'DELETE',
						deleted: true,
					}),
				],
				5,
			),
		);
		const result = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(result, { outcome: 'completed' });
		assert.strictEqual(harness.state.pendingReplay, undefined);
		assert.ok(harness.events.includes('state:pendingReplay:clear'));
		assert.ok(!harness.events.includes('state:pendingReplay:4'));
		assert.deepStrictEqual(harness.api.pullCalls[0].request, {
			deviceId: DEVICE,
			lastPulledChangeId: 4,
			replayFromChangeId: 4,
		});
		assert.strictEqual(harness.storage.records.get(SESSION_A)?.isDeleted, true);
	});

	test('should clear a stale foreign pendingReplay marker at round start', async () => {
		for (const stale of [
			{ userId: OTHER, deviceId: DEVICE, fromChangeId: 7 },
			{ userId: OWNER, deviceId: OTHER_DEVICE, fromChangeId: 7 },
		]) {
			const harness = makeHarness({ state: { pendingReplay: stale } });
			harness.storage.putCursor(OWNER, DEVICE, 9);
			const result = await harness.coordinator.syncOnce();
			assert.deepStrictEqual(result, { outcome: 'completed' });
			assert.strictEqual(harness.state.pendingReplay, undefined);
			assert.strictEqual(harness.api.pullCalls[0].request.lastPulledChangeId, 9);
			assert.ok(harness.events.includes('state:pendingReplay:clear'));
		}
	});

	test('should ignore other-account and other-device cursor rows', async () => {
		const harness = makeHarness();
		harness.storage.putCursor(OTHER, DEVICE, 900);
		harness.storage.putCursor(OWNER, OTHER_DEVICE, 800);
		harness.api.setPullHandler((request) => {
			if (request.lastPulledChangeId === 0) {
				return {
					changes: [syncChange({ changeId: 3, sessionUuid: SESSION_A })],
					nextCursor: 3,
					hasMore: false,
				};
			}
			return { changes: [], nextCursor: request.lastPulledChangeId, hasMore: false };
		});
		assert.deepStrictEqual(await harness.coordinator.syncOnce(), { outcome: 'completed' });
		assert.strictEqual(harness.api.pullCalls[0].request.lastPulledChangeId, 0);
		assert.strictEqual(await harness.storage.getPullCursor(DEVICE, OWNER), 3);
		assert.strictEqual(await harness.storage.getPullCursor(DEVICE, OTHER), 900);
		const beforeSecond = harness.api.pullCalls.length;
		assert.deepStrictEqual(await harness.coordinator.syncOnce(), { outcome: 'completed' });
		assert.strictEqual(harness.api.pullCalls[beforeSecond].request.lastPulledChangeId, 3);
		assert.strictEqual(harness.api.pullCalls[beforeSecond].request.replayFromChangeId, 3);
	});

	test('should reset from zero with an overwrite write on the first page and clear the marker', async () => {
		const harness = makeHarness({ state: { cursorResetPending: true } });
		harness.storage.putCursor(OWNER, DEVICE, 50);
		harness.storage.putCursor(OTHER, DEVICE, 900);
		harness.api.setPullHandler((request) => {
			if (request.lastPulledChangeId === 0) {
				return {
					changes: [syncChange({ changeId: 1, sessionUuid: SESSION_A })],
					nextCursor: 1,
					hasMore: true,
				};
			}
			if (request.lastPulledChangeId === 1) {
				return {
					changes: [syncChange({ changeId: 2, sessionUuid: SESSION_B })],
					nextCursor: 2,
					hasMore: false,
				};
			}
			return { changes: [], nextCursor: request.lastPulledChangeId, hasMore: false };
		});
		const result = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(result, { outcome: 'completed' });
		assert.deepStrictEqual(harness.api.pullCalls[0].request, {
			deviceId: DEVICE,
			lastPulledChangeId: 0,
			replayFromChangeId: 0,
		});
		assert.strictEqual(harness.storage.records.get(SESSION_A)?.isSynced, true);
		assert.strictEqual(harness.storage.records.get(SESSION_B)?.isSynced, true);
		assert.strictEqual(harness.storage.cursorWrites[0].changeId, 1);
		assert.strictEqual(harness.storage.cursorWrites[0].overwrite, true);
		assert.strictEqual(harness.storage.cursorWrites[1].changeId, 2);
		assert.strictEqual(harness.storage.cursorWrites[1].overwrite, false);
		const resetRows = harness.storage.cursors.filter((row) => row.deviceId === DEVICE);
		assert.strictEqual(resetRows.length, 1);
		assert.strictEqual(resetRows[0].userId, OWNER);
		assert.strictEqual(resetRows[0].changeId, 2);
		assert.strictEqual(harness.state.cursorResetPending, false);
		const overwriteIndex = harness.events.findIndex((event) => event.startsWith('cursor:set:') && event.endsWith(':overwrite'));
		const clearIndex = harness.events.indexOf('state:cursorResetPending:false');
		assert.ok(overwriteIndex >= 0);
		assert.ok(clearIndex > overwriteIndex);
	});

	test('should keep cursorResetPending when the reset pull fails before writing', async () => {
		const harness = makeHarness({ state: { cursorResetPending: true } });
		harness.storage.putCursor(OWNER, DEVICE, 50);
		harness.api.setPullHandler(() => {
			throw new SyncHttpError({ code: 'SYNC_SERVER', httpStatus: 500 });
		});
		const result = await harness.coordinator.syncOnce();
		assert.strictEqual(result.outcome, 'failed');
		assert.strictEqual(harness.state.cursorResetPending, true);
		assert.strictEqual(harness.storage.cursorWrites.length, 0);
		assert.strictEqual(harness.api.pullCalls[0].request.lastPulledChangeId, 0);
	});

	test('should exclude malformed local rows from push and keep them dirty', async () => {
		const harness = makeHarness();
		harness.storage.putRecord(
			baseRecord({ sessionUuid: SESSION_A, projectName: '   ', lastModified: '2026-12-19T04:00:00' }),
		);
		harness.storage.putRecord(
			baseRecord({
				sessionUuid: SESSION_B,
				projectName: 'valid',
				lastModified: '2026-12-19T05:30:00',
			}),
		);
		const result = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(result, { outcome: 'completed' });
		assert.strictEqual(harness.api.pushCalls.length, 1);
		assert.deepStrictEqual(
			harness.api.pushCalls[0].request.sessions.map((session) => session.sessionUuid),
			[SESSION_B],
		);
		assert.strictEqual(harness.storage.records.get(SESSION_A)?.isSynced, false);
		assert.strictEqual(harness.storage.records.get(SESSION_B)?.isSynced, true);
		assert.deepStrictEqual(harness.logs.warns, [
			{ message: 'Skipped malformed local sessions during sync push.', detail: '1' },
		]);

		const empty = makeHarness();
		empty.storage.putRecord(baseRecord({ sessionUuid: SESSION_A, language: '' }));
		assert.deepStrictEqual(await empty.coordinator.syncOnce(), { outcome: 'completed' });
		assert.strictEqual(empty.api.pushCalls.length, 0);
		assert.strictEqual(empty.storage.records.get(SESSION_A)?.isSynced, false);
		assert.deepStrictEqual(empty.logs.warns, [
			{ message: 'Skipped malformed local sessions during sync push.', detail: '1' },
		]);
	});

	test('should push in 500-row chunks and keep a locally edited row dirty', async () => {
		const harness = makeHarness();
		for (let index = 0; index < PUSH_BATCH_SIZE + 1; index += 1) {
			harness.storage.putRecord(
				baseRecord({
					sessionUuid: uuidFor(index),
					projectName: `project-${index}`,
					lastModified: '2026-12-19T04:00:00',
				}),
			);
		}
		let mutatedUuid = '';
		let mutated = false;
		harness.api.setPushHandler((request) => {
			if (!mutated) {
				mutated = true;
				mutatedUuid = request.sessions[0].sessionUuid;
				const existing = harness.storage.records.get(mutatedUuid);
				assert.ok(existing !== undefined);
				harness.storage.records.set(mutatedUuid, {
					...existing,
					lastModified: '2026-12-19T05:59:59',
				});
			}
			return { nextCursor: 999999 };
		});
		const result = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(result, { outcome: 'completed' });
		assert.strictEqual(harness.api.pushCalls.length, 2);
		assert.strictEqual(harness.api.pushCalls[0].request.sessions.length, PUSH_BATCH_SIZE);
		assert.strictEqual(harness.api.pushCalls[1].request.sessions.length, 1);
		assert.strictEqual(harness.storage.markSyncCalls.length, 2);
		assert.strictEqual(harness.storage.pushAtWrites.length, 2);
		assert.strictEqual(harness.storage.lastSyncWrites.length, 1);
		assert.strictEqual(harness.storage.records.get(mutatedUuid)?.isSynced, false);
		const syncedCount = [...harness.storage.records.values()].filter((record) => record.isSynced).length;
		assert.strictEqual(syncedCount, PUSH_BATCH_SIZE);
	});

	test('should keep remaining batches dirty when a later push batch fails', async () => {
		const harness = makeHarness();
		for (let index = 0; index < PUSH_BATCH_SIZE + 1; index += 1) {
			harness.storage.putRecord(
				baseRecord({
					sessionUuid: uuidFor(index),
					projectName: `project-${index}`,
					lastModified: '2026-12-19T04:00:00',
				}),
			);
		}
		let pushAttempts = 0;
		harness.api.setPushHandler(() => {
			pushAttempts += 1;
			if (pushAttempts === 2) {
				throw new SyncHttpError({ code: 'SYNC_SERVER', httpStatus: 500 });
			}
			return { nextCursor: 123 };
		});
		const result = await harness.coordinator.syncOnce();
		assert.strictEqual(result.outcome, 'failed');
		if (result.outcome === 'failed') {
			assert.strictEqual(result.error.code, 'SYNC_SERVER');
		}
		assert.strictEqual(harness.api.pushCalls.length, 2);
		assert.strictEqual(harness.api.pullCalls.length, 1);
		assert.strictEqual(harness.storage.pushAtWrites.length, 1);
		assert.strictEqual(harness.storage.lastSyncWrites.length, 0);
		assert.strictEqual(harness.storage.markSyncCalls.length, 1);
		const values = [...harness.storage.records.values()];
		assert.strictEqual(values.filter((record) => record.isSynced).length, PUSH_BATCH_SIZE);
		assert.strictEqual(values.filter((record) => !record.isSynced).length, 1);
		assert.strictEqual(harness.bindingState.recordFailures[0]?.code, 'SYNC_SERVER');
	});

	test('should isolate owners on pull and push', async () => {
		const harness = makeHarness();
		harness.storage.putRecord(
			baseRecord({
				sessionUuid: SESSION_A,
				ownerUserId: null,
				projectName: 'null-owner',
				lastModified: '2026-12-19T04:00:00',
			}),
		);
		harness.storage.putRecord(
			baseRecord({
				sessionUuid: SESSION_B,
				ownerUserId: OTHER,
				projectName: 'other-owner',
				lastModified: '2026-12-19T04:01:00',
			}),
		);
		harness.storage.putRecord(
			baseRecord({
				sessionUuid: SESSION_C,
				ownerUserId: OWNER,
				projectName: 'own-owner',
				lastModified: '2026-12-19T04:02:00',
			}),
		);
		harness.storage.putRecord(
			baseRecord({
				sessionUuid: SESSION_D,
				ownerUserId: OTHER,
				projectName: 'foreign-clean',
				isSynced: true,
				lastModified: '2026-12-19T04:03:00',
			}),
		);
		harness.api.setPullHandler((request) => {
			if (request.lastPulledChangeId === 0) {
				return {
					changes: [
						syncChange({ changeId: 1, sessionUuid: SESSION_D, projectName: 'overwritten' }),
						syncChange({ changeId: 2, sessionUuid: SESSION_D, op: 'DELETE', deleted: true }),
					],
					nextCursor: 2,
					hasMore: false,
				};
			}
			return { changes: [], nextCursor: request.lastPulledChangeId, hasMore: false };
		});
		const result = await harness.coordinator.syncOnce();
		assert.deepStrictEqual(result, { outcome: 'completed' });
		assert.strictEqual(harness.api.pushCalls.length, 1);
		const pushed = harness.api.pushCalls[0].request.sessions.map((session) => session.sessionUuid);
		assert.deepStrictEqual(pushed.sort(), [SESSION_A, SESSION_C].sort());
		assert.strictEqual(harness.storage.records.get(SESSION_A)?.ownerUserId, OWNER);
		assert.strictEqual(harness.storage.records.get(SESSION_A)?.isSynced, true);
		assert.strictEqual(harness.storage.records.get(SESSION_C)?.isSynced, true);
		assert.strictEqual(harness.storage.records.get(SESSION_B)?.isSynced, false);
		assert.strictEqual(harness.storage.records.get(SESSION_B)?.ownerUserId, OTHER);
		assert.strictEqual(harness.storage.records.get(SESSION_D)?.projectName, 'foreign-clean');
		assert.strictEqual(harness.storage.records.get(SESSION_D)?.isDeleted, false);
		assert.strictEqual(harness.storage.records.get(SESSION_D)?.ownerUserId, OTHER);
	});

	test('should log only fixed text and safe codes when failure recording or clearing fails', async () => {
		const failure = makeHarness({
			binding: {
				recordFailureError: new Error(`${SERVER_URL} ${API_KEY} /tmp/private/record-failure`),
			},
		});
		const leaky = new AppError({
			code: 'SYNC_SERVER',
			message: `raw ${SERVER_URL} ${API_KEY} /tmp/private/path`,
			hint: '/tmp/private/hint',
		});
		failure.api.setPullHandler(() => {
			throw leaky;
		});
		const failed = await failure.coordinator.syncOnce();
		assert.strictEqual(failed.outcome, 'failed');
		assert.strictEqual(failure.bindingState.recordFailureCalls, 1);
		assert.strictEqual(failure.bindingState.clearFailureCalls, 0);
		assert.deepStrictEqual(failure.logs.warns, [
			{ message: 'Sync failure could not be recorded.', detail: 'SYNC_SERVER' },
			{ message: 'Sync failed.', detail: 'SYNC_SERVER' },
		]);
		const failureLogText = JSON.stringify(failure.logs);
		assert.ok(!failureLogText.includes(SERVER_URL));
		assert.ok(!failureLogText.includes(API_KEY));
		assert.ok(!failureLogText.includes('/tmp/private'));

		const clear = makeHarness({
			binding: {
				clearFailureError: new Error(`${SERVER_URL} ${API_KEY} /tmp/private/clear-failure`),
			},
		});
		assert.deepStrictEqual(await clear.coordinator.syncOnce(), { outcome: 'completed' });
		assert.deepStrictEqual(clear.logs.warns, [
			{ message: 'Sync failure state could not be cleared.' },
		]);
		const clearLogText = JSON.stringify(clear.logs);
		assert.ok(!clearLogText.includes(SERVER_URL));
		assert.ok(!clearLogText.includes(API_KEY));
		assert.ok(!clearLogText.includes('/tmp/private'));
	});
});

function wireServer(
	handler: (path: string, body: unknown) => { status?: number; payload: unknown },
): Promise<{ server: http.Server; baseUrl: string }> {
	return new Promise((resolve) => {
		const server = http.createServer((request, response) => {
			const chunks: Buffer[] = [];
			request.on('data', (chunk: Buffer) => {
				chunks.push(chunk);
			});
			request.on('end', () => {
				const raw = Buffer.concat(chunks).toString('utf8');
				let body: unknown;
				try {
					body = raw.length === 0 ? undefined : JSON.parse(raw);
				} catch {
					body = undefined;
				}
				const result = handler(request.url ?? '', body);
				response.writeHead(result.status ?? 200, { 'content-type': 'application/json' });
				response.end(JSON.stringify({ success: (result.status ?? 200) >= 200 && (result.status ?? 200) < 300, data: result.payload }));
			});
		});
		server.listen(0, '127.0.0.1', () => {
			const address = server.address();
			assert.ok(address !== null && typeof address === 'object');
			resolve({ server, baseUrl: `http://127.0.0.1:${address.port}/ctt-server` });
		});
	});
}

function loopbackFetch(): SyncFetch {
	return (input, init) =>
		new Promise<SyncFetchResponse>((resolve, reject) => {
			const parsed = new URL(input);
			const request = http.request(
				{
					hostname: parsed.hostname,
					port: parsed.port,
					path: `${parsed.pathname}${parsed.search}`,
					method: init.method,
					headers: { ...init.headers, connection: 'close' },
				},
				(response) => {
					const chunks: Buffer[] = [];
					response.on('data', (chunk: Buffer) => {
						chunks.push(chunk);
					});
					response.on('end', () => {
						const text = Buffer.concat(chunks).toString('utf8');
						resolve({
							status: response.statusCode ?? 0,
							headers: {
								get(name) {
									const value = response.headers[name.toLowerCase()];
									if (Array.isArray(value)) {
										return value.join(',');
									}
									return value ?? null;
								},
							},
							readText: async () => text,
						});
					});
				},
			);
			request.on('error', reject);
			if (init.body !== undefined) {
				request.write(init.body);
			}
			request.end();
		});
}

suite('Sync coordinator loopback E2E', () => {
	test('should converge through real createSyncApi against a loopback HTTP server', async () => {
		const requests: Array<{ path: string; body: Record<string, unknown> }> = [];
		const { server, baseUrl } = await wireServer((path, body) => {
			requests.push({ path, body: body as Record<string, unknown> });
			if (path.endsWith('/api/v1/sync/pull')) {
				const request = body as SyncPullRequest;
				if (request.lastPulledChangeId === 0) {
					return {
						payload: {
							changes: [
								syncChange({
									changeId: 7,
									sessionUuid: SESSION_B,
									projectName: 'loopback-remote',
								}),
							],
							nextCursor: 7,
							hasMore: false,
						},
					};
				}
				return {
					payload: {
						changes: [],
						nextCursor: request.lastPulledChangeId,
						hasMore: false,
					},
				};
			}
			if (path.endsWith('/api/v1/sync/push')) {
				return { payload: { nextCursor: 424242 } };
			}
			return { status: 404, payload: {} };
		});
		try {
			const canonical = canonicalizeServerUrl(baseUrl);
			assert.ok(canonical.ok);
			const api = createSyncApi({
				server: canonical.value,
				expectedOrigin: canonical.value.origin,
				fetchImpl: loopbackFetch(),
				environment: {},
				maxRetries: 0,
			});
			const storage = createFakeStorage(DEVICE, []);
			storage.putRecord(
				baseRecord({ sessionUuid: SESSION_A, projectName: 'loopback-local' }),
			);
			const state = createFakeState([]);
			const binding: SyncCoordinatorBinding = {
				async getStatus() {
					return { bound: true, serverUserId: OWNER };
				},
				async withDeviceRecovery(operation) {
					return await operation(API_KEY, api);
				},
				async recordFailure() {
					throw new Error('unexpected failure');
				},
				async clearFailure() {},
			};
			const coordinator = createSyncCoordinator({
				getSettings: () => ({ syncEnabled: true, syncIntervalMinutes: 5 }),
				getServerUrl: () => baseUrl,
				binding,
				state,
				storage,
				platform: 'macOS',
				ideName: 'VSCode',
				ideVersion: '1.151.0',
				now: () => NOW,
			});
			const result = await coordinator.syncOnce();
			assert.deepStrictEqual(result, { outcome: 'completed' });
			assert.strictEqual(requests.length, 3);
			assert.ok(requests[0].path.endsWith('/ctt-server/api/v1/sync/pull'));
			assert.ok(requests[1].path.endsWith('/ctt-server/api/v1/sync/push'));
			assert.ok(requests[2].path.endsWith('/ctt-server/api/v1/sync/pull'));
			assert.deepStrictEqual(requests[0].body, {
				deviceId: DEVICE,
				lastPulledChangeId: 0,
				replayFromChangeId: 0,
			});
			assert.deepStrictEqual(requests[2].body, {
				deviceId: DEVICE,
				lastPulledChangeId: 7,
				replayFromChangeId: 7,
			});
			const pushed = requests[1].body as unknown as SyncPushRequest;
			assert.strictEqual(pushed.deviceId, DEVICE);
			assert.strictEqual(pushed.sessions.length, 1);
			assert.strictEqual(pushed.sessions[0].sessionUuid, SESSION_A);
			assert.strictEqual(pushed.sessions[0].projectName, 'loopback-local');
			assert.strictEqual(storage.records.get(SESSION_A)?.isSynced, true);
			assert.strictEqual(storage.records.get(SESSION_B)?.projectName, 'loopback-remote');
			assert.strictEqual(storage.records.get(SESSION_B)?.isSynced, true);
			assert.strictEqual(await storage.getPullCursor(DEVICE, OWNER), 7);
			assert.strictEqual(storage.pushAtWrites.length, 1);
			assert.strictEqual(storage.lastSyncWrites.length, 1);
		} finally {
			await new Promise<void>((resolve, reject) => {
				server.close((error) => (error ? reject(error) : resolve()));
			});
		}
	});
});
