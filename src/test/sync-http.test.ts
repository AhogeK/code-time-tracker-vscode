import * as assert from 'assert';
import { createServer } from 'http';
import { gzipSync } from 'zlib';
import {
	createSyncHttpClient,
	isDeviceUnknownError,
	proxyConfigurationIssue,
	SyncHttpError,
	SyncResponseTooLargeError,
	type SyncFetch,
	type SyncFetchResponse,
} from '../sync/http';
import { canonicalizeServerUrl } from '../sync/server-url';
import { syntheticKey } from './sync-test-helpers';

const KEY = syntheticKey();
const SERVER = canonicalizeServerUrl('https://ctt.example.test/ctt-server');
assert.ok(SERVER.ok);
const SERVER_VALUE = SERVER.value;

function response(status: number, body: unknown, headers: Record<string, string> = {}): SyncFetchResponse {
	const lower = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
	const text = typeof body === 'string' ? body : JSON.stringify(body);
	return {
		status,
		headers: { get: (name) => lower.get(name.toLowerCase()) ?? null },
		readText: async (maxBytes) => {
			if (Buffer.byteLength(text, 'utf8') > maxBytes) {
				throw new SyncResponseTooLargeError();
			}
			return text;
		},
	};
}

function makeClient(overrides: Partial<Parameters<typeof createSyncHttpClient>[0]> = {}) {
	const calls: { input: string; init: Parameters<SyncFetch>[1] }[] = [];
	const sleeps: number[] = [];
	const baseFetch: SyncFetch = overrides.fetchImpl ?? (async () => response(200, { success: true, data: { ok: true } }));
	const client = createSyncHttpClient({
		server: SERVER_VALUE,
		expectedOrigin: SERVER_VALUE.origin,
		environment: {},
		maxRetries: 0,
		sleep: async (ms) => {
			sleeps.push(ms);
		},
		...overrides,
		fetchImpl: async (input, init) => {
			calls.push({ input, init });
			return baseFetch(input, init);
		},
	});
	return { client, calls, sleeps };
}

suite('Sync HTTP client', () => {
	test('should send bearer auth, context path, no credentials and exact JSON headers', async () => {
		const { client, calls } = makeClient();
		assert.deepStrictEqual(await client.get(KEY, '/api/v1/users/me'), { ok: true });
		assert.strictEqual(calls.length, 1);
		assert.strictEqual(calls[0].input, `${SERVER_VALUE.baseUrl}/api/v1/users/me`);
		assert.strictEqual(calls[0].init.method, 'GET');
		assert.strictEqual(calls[0].init.headers.Authorization, `Bearer ${KEY}`);
		assert.strictEqual(calls[0].init.headers.Accept, 'application/json');
		assert.strictEqual(calls[0].init.redirect, 'error');
		assert.strictEqual(calls[0].init.credentials, 'omit');
		assert.strictEqual(calls[0].init.body, undefined);
	});

	test('should parse both flat and wrapped error envelopes and keep safe traceId', async () => {
		const flat = makeClient({
			fetchImpl: async () => response(401, {
				code: 'AUTH_010',
				message: `invalid key ${KEY}`,
				traceId: 'trace-123',
			}),
		});
		await assert.rejects(
			() => flat.client.get(KEY, '/api/v1/users/me'),
			(error: unknown) => {
				assert.ok(error instanceof SyncHttpError);
				assert.strictEqual(error.code, 'SYNC_AUTH_FAILED');
				assert.strictEqual(error.traceId, 'trace-123');
				assert.ok(!error.message.includes(KEY));
				return true;
			},
		);
		const wrapped = makeClient({
			fetchImpl: async () => response(403, {
				success: false,
				data: { code: 'AUTH_020', traceId: 'trace-456', message: 'scope missing' },
			}),
		});
		await assert.rejects(
			() => wrapped.client.get(KEY, '/api/v1/users/me'),
			(error: unknown) => error instanceof SyncHttpError &&
				error.code === 'SYNC_AUTH_FAILED' &&
				error.traceId === 'trace-456' &&
				(error.httpStatus === 403),
		);
		const unsafeTrace = makeClient({
			fetchImpl: async () => response(401, { code: 'AUTH_010', traceId: 'trace/bad path' }),
		});
		await assert.rejects(
			() => unsafeTrace.client.get(KEY, '/api/v1/users/me'),
			(error: unknown) => error instanceof SyncHttpError && error.traceId === undefined,
		);
	});

	test('should map 409 device conflict and 404 wrong-route without calling it revoked', async () => {
		const conflict = makeClient({
			fetchImpl: async () => response(409, { code: 'DEVICE_001', traceId: 'trace-conflict' }),
		});
		await assert.rejects(
			() => conflict.client.post(KEY, '/api/v1/devices', {}),
			(error: unknown) => error instanceof SyncHttpError &&
				error.code === 'SYNC_DEVICE_CONFLICT' &&
				error.httpStatus === 409 &&
				error.traceId === 'trace-conflict',
		);
		const wrongRoute = makeClient({
			fetchImpl: async () => response(404, { code: 'COMMON_002', traceId: 'trace-404' }),
		});
		await assert.rejects(
			() => wrongRoute.client.get(KEY, '/api/v1/users/me'),
			(error: unknown) => {
				assert.ok(error instanceof SyncHttpError);
				assert.strictEqual(error.code, 'SYNC_SERVER');
				assert.strictEqual(error.httpStatus, 404);
				assert.strictEqual(error.serverCode, 'COMMON_002');
				assert.strictEqual(isDeviceUnknownError(error), true);
				return true;
			},
		);
	});

	test('should treat 401/403 as terminal with no retry', async () => {
		const { client, calls, sleeps } = makeClient({
			maxRetries: 2,
			fetchImpl: async () => response(401, { code: 'AUTH_010' }),
		});
		await assert.rejects(() => client.get(KEY, '/api/v1/users/me'), (error: unknown) =>
			error instanceof SyncHttpError && error.code === 'SYNC_AUTH_FAILED');
		assert.strictEqual(calls.length, 1);
		assert.deepStrictEqual(sleeps, []);
	});

	test('should honor 429 Retry-After header over body and retry within bounds', async () => {
		const now = Date.parse('2026-12-19T00:00:00Z');
		let call = 0;
		const fetchImpl: SyncFetch = async () => {
			call += 1;
			if (call === 1) {
				return response(429, {
					code: 'RATE_LIMIT_001',
					retryAfter: '2026-12-19T00:00:05Z',
					traceId: 'trace-429',
				}, { 'Retry-After': '2' });
			}
			return response(200, { success: true, data: { ok: true } });
		};
		const { client, sleeps } = makeClient({
			maxRetries: 2,
			now: () => now,
			fetchImpl,
		});
		assert.deepStrictEqual(await client.get(KEY, '/api/v1/users/me'), { ok: true });
		assert.deepStrictEqual(sleeps, [2000]);
	});

	test('should use body retryAfter when header is absent and reject delays over 60 seconds', async () => {
		const now = Date.parse('2026-12-19T00:00:00Z');
		let call = 0;
		const retryClient = makeClient({
			maxRetries: 2,
			now: () => now,
			fetchImpl: async () => {
				call += 1;
				if (call === 1) {
					return response(429, {
						data: { code: 'RATE_LIMIT_001', retryAfter: '2026-12-19T00:00:03Z' },
					});
				}
				return response(200, { success: true, data: {} });
			},
		});
		await retryClient.client.get(KEY, '/api/v1/users/me');
		assert.deepStrictEqual(retryClient.sleeps, [3000]);

		const tooLong = makeClient({
			maxRetries: 2,
			now: () => now,
			fetchImpl: async () => response(429, { code: 'RATE_LIMIT_001', retryAfter: '2026-12-19T00:02:00Z' }),
		});
		await assert.rejects(
			() => tooLong.client.get(KEY, '/api/v1/users/me'),
			(error: unknown) => error instanceof SyncHttpError &&
				error.code === 'SYNC_RATE_LIMITED' &&
				error.retryAfterMs === 120_000 &&
				error.traceId === undefined,
		);
		assert.deepStrictEqual(tooLong.sleeps, []);
	});

	test('should fall back to backoff for malformed or negative retry signals', async () => {
		const now = Date.parse('2026-12-19T00:00:00Z');
		let call = 0;
		const { client, sleeps } = makeClient({
			maxRetries: 1,
			retryBaseDelayMs: 10,
			now: () => now,
			fetchImpl: async () => {
				call += 1;
				if (call === 1) {
					return response(429, { code: 'RATE_LIMIT_001', retryAfter: 'not-a-date' }, { 'Retry-After': '-1' });
				}
				return response(200, { success: true, data: {} });
			},
		});
		await client.get(KEY, '/api/v1/users/me');
		assert.deepStrictEqual(sleeps, [10]);
	});

	test('should reject impossible calendar dates in retryAfter and fall back to backoff', async () => {
		const now = Date.parse('2026-12-19T00:00:00Z');
		let call = 0;
		const { client, sleeps } = makeClient({
			maxRetries: 1,
			retryBaseDelayMs: 10,
			now: () => now,
			fetchImpl: async () => {
				call += 1;
				if (call === 1) {
					return response(429, { code: 'RATE_LIMIT_001', retryAfter: '2027-02-30T00:00:00Z' });
				}
				return response(200, { success: true, data: {} });
			},
		});
		await client.get(KEY, '/api/v1/users/me');
		assert.deepStrictEqual(sleeps, [10]);
	});

	test('should retry 5xx/network/timeout with bounded backoff and fail closed after exhaustion', async () => {
		const calls: number[] = [];
		const sleeps: number[] = [];
		const { client } = makeClient({
			maxRetries: 2,
			retryBaseDelayMs: 10,
			sleep: async (ms) => {
				sleeps.push(ms);
			},
			fetchImpl: async () => {
				calls.push(1);
				return response(503, { code: 'SYSTEM_001', traceId: 'trace-503' });
			},
		});
		await assert.rejects(
			() => client.get(KEY, '/api/v1/users/me'),
			(error: unknown) => error instanceof SyncHttpError &&
				error.code === 'SYNC_SERVER' &&
				error.traceId === 'trace-503',
		);
		assert.strictEqual(calls.length, 3);
		assert.deepStrictEqual(sleeps, [10, 20]);

		const networkSleeps: number[] = [];
		const timeoutClient = createSyncHttpClient({
			server: SERVER_VALUE,
			expectedOrigin: SERVER_VALUE.origin,
			timeoutMs: 10,
			maxRetries: 0,
			sleep: async (ms) => {
				networkSleeps.push(ms);
			},
			fetchImpl: (_input, init) => new Promise<SyncFetchResponse>((_resolve, reject) => {
				init.signal.addEventListener('abort', () => reject(new Error('aborted')));
			}),
		});
		await assert.rejects(
			() => timeoutClient.get(KEY, '/api/v1/users/me'),
			(error: unknown) => error instanceof SyncHttpError && error.code === 'SYNC_NETWORK',
		);
		assert.deepStrictEqual(networkSleeps, []);
	});

	test('should fail closed on origin mismatch and every proxy signal with zero fetch', async () => {
		for (const overrides of [
			{ expectedOrigin: 'https://other.example.test' },
			{ httpProxy: () => 'http://proxy.example.test:8080' },
			{ environment: { HTTP_PROXY: 'http://proxy.example.test' } },
			{ environment: { ALL_PROXY: 'socks5://proxy.example.test' } },
			{ environment: { https_proxy: 'http://proxy.example.test' } },
		] as const) {
			let fetchCalls = 0;
			const expectedCode = 'expectedOrigin' in overrides ? 'SYNC_NOT_BOUND' : 'SYNC_PROXY_UNSUPPORTED';
			const { client } = makeClient({
				...overrides,
				fetchImpl: async () => {
					fetchCalls += 1;
					return response(200, { success: true, data: {} });
				},
			});
			await assert.rejects(
				() => client.get(KEY, '/api/v1/users/me'),
				(error: unknown) => error instanceof SyncHttpError && error.code === expectedCode,
			);
			assert.strictEqual(fetchCalls, 0);
		}
		assert.strictEqual(proxyConfigurationIssue('http://proxy.example.test'), 'Proxy configuration is not supported for cloud sync.');
	});

	test('should reject malformed success envelopes and invalid paths without leaking body text', async () => {
		const malformed = makeClient({
			fetchImpl: async () => response(200, { success: false, data: { token: KEY } }),
		});
		await assert.rejects(
			() => malformed.client.get(KEY, '/api/v1/users/me'),
			(error: unknown) => error instanceof SyncHttpError &&
				error.code === 'SYNC_SERVER' &&
				!error.message.includes(KEY),
		);
		const badPath = makeClient();
		await assert.rejects(
			() => badPath.client.get(KEY, '/api/v1/users/me?token=x'),
			(error: unknown) => error instanceof SyncHttpError && error.code === 'CONFIG_INVALID',
		);
		assert.strictEqual(badPath.calls.length, 0);
	});

	test('should transparently handle a gzip-encoded response from a loopback server', async () => {
		const server = createServer((_request, response) => {
			const body = gzipSync(JSON.stringify({ success: true, data: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } }));
			response.writeHead(200, {
				'Content-Type': 'application/json',
				'Content-Encoding': 'gzip',
			});
			response.end(body);
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		try {
			const address = server.address();
			assert.ok(address !== null && typeof address === 'object');
			const canonical = canonicalizeServerUrl(`http://127.0.0.1:${address.port}/ctt-server`);
			assert.ok(canonical.ok);
			const client = createSyncHttpClient({
				server: canonical.value,
				expectedOrigin: canonical.value.origin,
				environment: {},
				maxRetries: 0,
			});
			const data = await client.get(KEY, '/api/v1/users/me');
			assert.deepStrictEqual(data, { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
		} finally {
			await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
		}
	});

	test('should refuse an oversized response body instead of buffering it', async () => {
		const oversized = makeClient({
			fetchImpl: async () => ({
				status: 200,
				headers: { get: (name) => (name.toLowerCase() === 'content-length' ? '2097152' : null) },
				readText: async () => {
					throw new SyncResponseTooLargeError();
				},
			}),
		});
		await assert.rejects(
			() => oversized.client.get(KEY, '/api/v1/users/me'),
			(error: unknown) => error instanceof SyncHttpError && error.code === 'SYNC_SERVER',
		);
		assert.deepStrictEqual(oversized.sleeps, []);
	});

	test('should abort a stalled response body through the attempt timeout', async () => {
		const stalled = makeClient({
			timeoutMs: 20,
			maxRetries: 0,
			fetchImpl: async () => ({
				status: 200,
				headers: { get: () => null },
				readText: async () => await new Promise<string>(() => undefined),
			}),
		});
		await assert.rejects(
			() => stalled.client.get(KEY, '/api/v1/users/me'),
			(error: unknown) => error instanceof SyncHttpError && error.code === 'SYNC_NETWORK',
		);
	});

	test('should send public GETs without Authorization using the context path', async () => {
		const { client, calls } = makeClient();
		assert.deepStrictEqual(await client.getPublic('/api/v1/config/public'), { ok: true });
		assert.strictEqual(calls.length, 1);
		assert.strictEqual(calls[0].input, `${SERVER_VALUE.baseUrl}/api/v1/config/public`);
		assert.strictEqual(calls[0].init.method, 'GET');
		assert.strictEqual('Authorization' in calls[0].init.headers, false);
		assert.strictEqual(calls[0].init.headers.Accept, 'application/json');
		assert.strictEqual(calls[0].init.redirect, 'error');
		assert.strictEqual(calls[0].init.credentials, 'omit');
		assert.strictEqual(calls[0].init.body, undefined);
	});

	test('should fail closed on public path traversal and proxy before fetching', async () => {
		const badPath = makeClient();
		await assert.rejects(
			() => badPath.client.getPublic('/api/v1/config/public?token=x'),
			(error: unknown) => error instanceof SyncHttpError && error.code === 'CONFIG_INVALID',
		);
		await assert.rejects(
			() => badPath.client.getPublic('/api/v1/config/../public'),
			(error: unknown) => error instanceof SyncHttpError && error.code === 'CONFIG_INVALID',
		);
		assert.strictEqual(badPath.calls.length, 0);

		const proxied = makeClient({ httpProxy: () => 'http://proxy.example.test:8080' });
		await assert.rejects(
			() => proxied.client.getPublic('/api/v1/config/public'),
			(error: unknown) => error instanceof SyncHttpError && error.code === 'SYNC_PROXY_UNSUPPORTED',
		);
		assert.strictEqual(proxied.calls.length, 0);
	});

	test('should map malformed public envelopes to SYNC_SERVER without leaking payload', async () => {
		const malformed = makeClient({
			fetchImpl: async () => response(200, { success: false, data: { termsVersion: '1.0.0' } }),
		});
		await assert.rejects(
			() => malformed.client.getPublic('/api/v1/config/public'),
			(error: unknown) => error instanceof SyncHttpError && error.code === 'SYNC_SERVER',
		);
	});
});
