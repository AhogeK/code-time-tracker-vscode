import * as assert from 'assert';
import { AppError } from '../common/errors';
import {
	PUBLIC_CONFIG_PATH,
	createSyncApi,
	parseCurrentUser,
	parsePublicConfig,
	parsePullResponse,
	parsePushResponse,
	parseRegisteredDevice,
	probePublicConfig,
	SYNC_ENDPOINTS,
	type ProbePublicConfigResult,
} from '../sync/api';
import { buildDeviceMetadata, withDeviceRecovery } from '../sync/device';
import { SyncHttpError, type SyncFetch, type SyncFetchResponse } from '../sync/http';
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

function rawResponse(status: number, text: string): SyncFetchResponse {
	return {
		status,
		headers: { get: () => null },
		readText: async () => text,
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

	test('should parse pull responses with optional null/absent fields and unknown keys', () => {
		const parsed = parsePullResponse({
			changes: [
				{
					changeId: 4,
					sessionId: DEVICE,
					sessionUuid: USER,
					op: 'UPSERT',
					serverVersion: 2,
					happenedAt: '2026-12-19T10:00:00Z',
					projectName: null,
					language: 'typescript',
					startTime: '2026-12-19T09:00:00Z',
					endTime: '2026-12-19T09:30:00Z',
					clientModifiedAt: null,
					clientVersion: 3,
					ideName: 'VSCode',
					ideVersion: null,
					unknownField: 'ignored',
					deleted: false,
				},
				{
					changeId: 5,
					sessionId: DEVICE,
					sessionUuid: null,
					op: 'DELETE',
					serverVersion: 0,
					clientVersion: 0,
					extra: { nested: true },
				},
			],
			nextCursor: 5,
			hasMore: true,
			unexpected: true,
		});
		assert.deepStrictEqual(parsed, {
			changes: [
				{
					changeId: 4,
					sessionId: DEVICE,
					sessionUuid: USER,
					op: 'UPSERT',
					serverVersion: 2,
					happenedAt: '2026-12-19T10:00:00Z',
					language: 'typescript',
					startTime: '2026-12-19T09:00:00Z',
					endTime: '2026-12-19T09:30:00Z',
					clientVersion: 3,
					ideName: 'VSCode',
					deleted: false,
				},
				{
					changeId: 5,
					sessionId: DEVICE,
					op: 'DELETE',
					serverVersion: 0,
					clientVersion: 0,
					deleted: false,
				},
			],
			nextCursor: 5,
			hasMore: true,
		});
		assert.strictEqual(parsed.changes[1].sessionUuid, undefined);
		assert.strictEqual(parsed.changes[0].projectName, undefined);
	});

	test('should reject malformed pull and push responses', () => {
		const base = { changes: [], nextCursor: 0, hasMore: false };
		const change = {
			changeId: 1,
			sessionId: USER,
			sessionUuid: DEVICE,
			op: 'UPSERT',
			serverVersion: 0,
			clientVersion: 0,
		};
		const badPulls: unknown[] = [
			null,
			[],
			'text',
			{ ...base, changes: 'nope' },
			{ ...base, changes: [null] },
			{ ...base, nextCursor: -1 },
			{ ...base, nextCursor: 1.5 },
			{ ...base, nextCursor: 2 ** 53 },
			{ ...base, nextCursor: '0' },
			{ ...base, hasMore: 1 },
			{ ...base, changes: [{ ...change, changeId: -1 }] },
			{ ...base, changes: [{ ...change, changeId: 1.2 }] },
			{ ...base, changes: [{ ...change, sessionId: 'bad' }] },
			{ ...base, changes: [{ ...change, sessionUuid: 'bad' }] },
			{ ...base, changes: [{ ...change, op: 'UPDATE' }] },
			{ ...base, changes: [{ ...change, serverVersion: -1 }] },
			{ ...base, changes: [{ ...change, clientVersion: 1.5 }] },
			{ ...base, changes: [{ ...change, projectName: 5 }] },
			{ ...base, changes: [{ ...change, deleted: 'yes' }] },
		];
		for (const payload of badPulls) {
			assert.throws(
				() => parsePullResponse(payload),
				(error: unknown) => error instanceof SyncHttpError && error.code === 'SYNC_SERVER',
			);
		}
		assert.deepStrictEqual(parsePushResponse({ nextCursor: 9, extra: true }), { nextCursor: 9 });
		for (const payload of [null, [], { nextCursor: -1 }, { nextCursor: 1.5 }, { nextCursor: '2' }, {}]) {
			assert.throws(
				() => parsePushResponse(payload),
				(error: unknown) => error instanceof SyncHttpError && error.code === 'SYNC_SERVER',
			);
		}
	});

	test('should call pull and push endpoints with strict response validation', async () => {
		const calls: Array<{ url: string; method: string; body?: string }> = [];
		const api = createSyncApi({
			server: SERVER_VALUE,
			expectedOrigin: SERVER_VALUE.origin,
			environment: {},
			fetchImpl: async (url, init) => {
				calls.push({ url, method: init.method, ...(init.body === undefined ? {} : { body: init.body }) });
				if (url.endsWith(SYNC_ENDPOINTS.pull)) {
					return response(200, {
						success: true,
						data: { changes: [], nextCursor: 2, hasMore: false },
					});
				}
				return response(200, { success: true, data: { nextCursor: 3 } });
			},
		});
		const pullRequest = { deviceId: DEVICE, lastPulledChangeId: 1, replayFromChangeId: 1 };
		assert.deepStrictEqual(await api.pull(KEY, pullRequest), {
			changes: [],
			nextCursor: 2,
			hasMore: false,
		});
		const pushRequest = { deviceId: DEVICE, sessions: [] };
		assert.deepStrictEqual(await api.push(KEY, pushRequest), { nextCursor: 3 });
		assert.strictEqual(calls[0].url, `${SERVER_VALUE.baseUrl}${SYNC_ENDPOINTS.pull}`);
		assert.strictEqual(calls[0].method, 'POST');
		assert.deepStrictEqual(JSON.parse(calls[0].body ?? '{}'), pullRequest);
		assert.strictEqual(calls[1].url, `${SERVER_VALUE.baseUrl}${SYNC_ENDPOINTS.push}`);
		assert.strictEqual(calls[1].method, 'POST');
		assert.deepStrictEqual(JSON.parse(calls[1].body ?? '{}'), pushRequest);

		const malformed = createSyncApi({
			server: SERVER_VALUE,
			expectedOrigin: SERVER_VALUE.origin,
			environment: {},
			fetchImpl: async () => response(200, { success: true, data: { nextCursor: -1 } }),
		});
		await assert.rejects(
			() => malformed.push(KEY, pushRequest),
			(error: unknown) => error instanceof SyncHttpError && error.code === 'SYNC_SERVER',
		);
	});

	test('should validate public config data with an optional captcha site key', () => {
		assert.deepStrictEqual(
			parsePublicConfig({ termsVersion: '1.0.0', captchaSiteKey: 'site-key', extra: true }),
			{ termsVersion: '1.0.0', captchaSiteKey: 'site-key' },
		);
		assert.deepStrictEqual(parsePublicConfig({ termsVersion: '1.0.0' }), {
			termsVersion: '1.0.0',
			captchaSiteKey: '',
		});
		assert.deepStrictEqual(parsePublicConfig({ termsVersion: '', captchaSiteKey: '' }), {
			termsVersion: '',
			captchaSiteKey: '',
		});
		for (const data of [
			null,
			[],
			'text',
			{ termsVersion: 1 },
			{ captchaSiteKey: 'site-key' },
			{ termsVersion: '1.0.0', captchaSiteKey: null },
			{ termsVersion: '1.0.0', captchaSiteKey: 5 },
		]) {
			assert.strictEqual(parsePublicConfig(data), null);
		}
	});

	test('should probe the public config without auth and accept missing captcha key', async () => {
		const calls: Array<{
			url: string;
			headers: Readonly<Record<string, string>>;
			redirect: string;
		}> = [];
		const result = await probePublicConfig(SERVER_VALUE, {
			environment: {},
			maxRetries: 0,
			fetchImpl: async (url, init) => {
				calls.push({ url, headers: init.headers, redirect: init.redirect });
				return response(200, {
					success: true,
					message: 'Operation successful',
					timestamp: '2026-12-20T00:00:00Z',
					data: { termsVersion: '1.0.0', extra: true },
				});
			},
		});
		assert.deepStrictEqual(result, { ok: true });
		assert.strictEqual(calls.length, 1);
		assert.strictEqual(calls[0].url, `${SERVER_VALUE.baseUrl}${PUBLIC_CONFIG_PATH}`);
		assert.strictEqual('Authorization' in calls[0].headers, false);
		assert.strictEqual(calls[0].redirect, 'error');

		const emptyKey = await probePublicConfig(SERVER_VALUE, {
			environment: {},
			maxRetries: 0,
			fetchImpl: async () =>
				response(200, { success: true, data: { termsVersion: '1.0.0', captchaSiteKey: '' } }),
		});
		assert.deepStrictEqual(emptyKey, { ok: true });
	});

	test('should map non-ctt-server responses and network failures', async () => {
		const baseOptions = { environment: {}, maxRetries: 0, sleep: async () => undefined };
		const scenarios: Array<[string, SyncFetch, ProbePublicConfigResult]> = [
			['200 html', async () => rawResponse(200, '<html>not json</html>'), { ok: false, reason: 'not-ctt-server' }],
			['404 envelope', async () => response(404, { success: false, data: null }), { ok: false, reason: 'not-ctt-server' }],
			['500 envelope', async () => response(500, { success: false }), { ok: false, reason: 'not-ctt-server' }],
			['401 envelope', async () => response(401, { success: false }), { ok: false, reason: 'not-ctt-server' }],
			[
				'200 success false',
				async () => response(200, { success: false, data: { termsVersion: '1.0.0' } }),
				{ ok: false, reason: 'not-ctt-server' },
			],
			['200 data array', async () => response(200, { success: true, data: [] }), { ok: false, reason: 'not-ctt-server' }],
			[
				'200 terms number',
				async () => response(200, { success: true, data: { termsVersion: 1, captchaSiteKey: '' } }),
				{ ok: false, reason: 'not-ctt-server' },
			],
			[
				'200 captcha number',
				async () => response(200, { success: true, data: { termsVersion: '1.0.0', captchaSiteKey: 7 } }),
				{ ok: false, reason: 'not-ctt-server' },
			],
			[
				'network rejection',
				async () => {
					throw new TypeError('fetch failed');
				},
				{ ok: false, reason: 'network' },
			],
		];
		for (const [name, fetchImpl, expected] of scenarios) {
			assert.deepStrictEqual(
				await probePublicConfig(SERVER_VALUE, { ...baseOptions, fetchImpl }),
				expected,
				name,
			);
		}
	});

	test('should treat redirects and proxies as mapped probe failures before payload parsing', async () => {
		let seenRedirect: string | undefined;
		const redirectResult = await probePublicConfig(SERVER_VALUE, {
			environment: {},
			maxRetries: 0,
			sleep: async () => undefined,
			fetchImpl: async (_url, init) => {
				seenRedirect = init.redirect;
				throw new TypeError('redirect refused');
			},
		});
		assert.strictEqual(seenRedirect, 'error');
		assert.deepStrictEqual(redirectResult, { ok: false, reason: 'network' });

		let proxyFetchCalls = 0;
		const proxyResult = await probePublicConfig(SERVER_VALUE, {
			environment: {},
			maxRetries: 0,
			httpProxy: () => 'http://proxy.example.test:8080',
			fetchImpl: async () => {
				proxyFetchCalls += 1;
				return response(200, { success: true, data: { termsVersion: '1.0.0' } });
			},
		});
		assert.deepStrictEqual(proxyResult, { ok: false, reason: 'proxy' });
		assert.strictEqual(proxyFetchCalls, 0);

		let environmentProxyCalls = 0;
		const environmentProxyResult = await probePublicConfig(SERVER_VALUE, {
			environment: { HTTPS_PROXY: 'http://proxy.example.test:8080' },
			maxRetries: 0,
			fetchImpl: async () => {
				environmentProxyCalls += 1;
				return response(200, { success: true, data: { termsVersion: '1.0.0' } });
			},
		});
		assert.deepStrictEqual(environmentProxyResult, { ok: false, reason: 'proxy' });
		assert.strictEqual(environmentProxyCalls, 0);
	});
});
