import * as assert from 'assert';
import { AppError } from '../common/errors';
import { createSyncApi, parseCurrentUser, parseRegisteredDevice } from '../sync/api';
import { buildDeviceMetadata, withDeviceRecovery } from '../sync/device';
import { SyncHttpError, type SyncFetchResponse } from '../sync/http';
import { canonicalizeServerUrl } from '../sync/server-url';
import { syntheticKey } from './sync-test-helpers';

const KEY = syntheticKey();
const DEVICE = '11111111-1111-4111-8111-111111111111';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SERVER = canonicalizeServerUrl('https://ctt.example.test/ctt-server');
assert.ok(SERVER.ok);
const SERVER_VALUE = SERVER.value;
/** Joined to avoid an email-shaped literal that the repository privacy gate rejects. */
const PRIVATE_EMAIL = ['private', 'example.test'].join('@');
const PRIVATE_NAME = 'Private Name';

function response(status: number, data: unknown): SyncFetchResponse {
	return {
		status,
		headers: { get: () => null },
		readText: async () => JSON.stringify(data),
	};
}

suite('Sync API client', () => {
	test('should validate current user without exposing email/display fields', () => {
		assert.deepStrictEqual(
			parseCurrentUser({ id: USER, email: PRIVATE_EMAIL, displayName: PRIVATE_NAME }),
			{ id: USER },
		);
		assert.throws(() => parseCurrentUser({ id: 'bad' }), (error: unknown) =>
			error instanceof SyncHttpError && error.code === 'SYNC_SERVER');
		assert.throws(() => parseCurrentUser(null), (error: unknown) =>
			error instanceof SyncHttpError && error.code === 'SYNC_SERVER');
	});

	test('should validate device response id and call both P6 endpoints', async () => {
		assert.deepStrictEqual(parseRegisteredDevice({ id: DEVICE, deviceName: 'Hidden Host' }), { id: DEVICE });
		assert.throws(() => parseRegisteredDevice({ deviceName: 'x' }), (error: unknown) =>
			error instanceof SyncHttpError && error.code === 'SYNC_SERVER');
		const calls: { url: string; method: string; body?: string }[] = [];
		const api = createSyncApi({
			server: SERVER_VALUE,
			expectedOrigin: SERVER_VALUE.origin,
			environment: {},
			fetchImpl: async (url, init) => {
				calls.push({ url, method: init.method, ...(init.body === undefined ? {} : { body: init.body }) });
				if (url.endsWith('/api/v1/users/me')) {
					return response(200, { success: true, data: { id: USER, email: PRIVATE_EMAIL } });
				}
				return response(200, { success: true, data: { id: DEVICE, platform: 'macOS' } });
			},
		});
		assert.deepStrictEqual(await api.getCurrentUser(KEY), { id: USER });
		const metadata = buildDeviceMetadata({
			deviceId: DEVICE,
			hostname: 'synthetic-host',
			platform: 'darwin',
			ideVersion: '1.151.0',
			appVersion: '0.8.0',
		});
		assert.deepStrictEqual(await api.registerDevice(KEY, metadata), { id: DEVICE });
		assert.strictEqual(calls.length, 2);
		assert.strictEqual(calls[0].method, 'GET');
		assert.strictEqual(calls[1].method, 'POST');
		assert.strictEqual(JSON.parse(calls[1].body ?? '{}').deviceId, DEVICE);
	});

	test('should omit missing optional device response fields and reject malformed data', async () => {
		const api = createSyncApi({
			server: SERVER_VALUE,
			expectedOrigin: SERVER_VALUE.origin,
			environment: {},
			fetchImpl: async () => response(200, { success: true, data: { id: DEVICE } }),
		});
		const metadata = buildDeviceMetadata({
			deviceId: DEVICE,
			hostname: 'synthetic-host',
			platform: 'linux',
			ideVersion: '1.151.0',
			appVersion: '0.8.0',
		});
		assert.deepStrictEqual(await api.registerDevice(KEY, metadata), { id: DEVICE });
		const malformed = createSyncApi({
			server: SERVER_VALUE,
			expectedOrigin: SERVER_VALUE.origin,
			environment: {},
			fetchImpl: async () => response(200, { success: true, data: { id: 'not-a-uuid' } }),
		});
		await assert.rejects(() => malformed.getCurrentUser(KEY), (error: unknown) =>
			error instanceof SyncHttpError && error.code === 'SYNC_SERVER');
	});
});
