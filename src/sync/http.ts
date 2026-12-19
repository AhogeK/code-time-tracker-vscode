import { AppError, type AppErrorCode } from '../common/errors';
import { canonicalizeServerUrl, type CanonicalServerUrl } from './server-url';

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 60_000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const TRACE_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const SERVER_CODE_PATTERN = /^[A-Z0-9_]{1,64}$/;
const PATH_PATTERN = /^\/api\/[A-Za-z0-9/_-]+$/;
/** Upper bound for a sync response body; the server never needs more than this for P6 endpoints. */
const MAX_RESPONSE_BYTES = 1_048_576;
/** `retryAfter` body values must be real ISO-8601 instants; lenient or impossible dates are rejected. */
const ISO_INSTANT_PATTERN =
	/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/;
const PROXY_ENVIRONMENT_KEYS = [
	'HTTP_PROXY',
	'HTTPS_PROXY',
	'ALL_PROXY',
	'http_proxy',
	'https_proxy',
	'all_proxy',
] as const;

const FIXED_ERROR_TEXT: Readonly<Partial<Record<AppErrorCode, string>>> = {
	SYNC_NOT_CONFIGURED: 'Cloud sync is not configured.',
	SYNC_AUTH_FAILED: 'The sync API key was rejected.',
	SYNC_DEVICE_REVOKED: 'This device is no longer registered for sync.',
	SYNC_DEVICE_CONFLICT: 'This device is registered to another account.',
	SYNC_RATE_LIMITED: 'The sync server is rate limiting requests.',
	SYNC_NETWORK: 'The sync server could not be reached.',
	SYNC_SERVER: 'The sync server returned an error.',
	CONFIG_INVALID: 'The sync configuration is invalid.',
};

export interface SyncFetchResponse {
	readonly status: number;
	readonly headers: { get(name: string): string | null };
	/**
	 * Reads the body as UTF-8 text. Implementations must refuse to buffer more than `maxBytes`
	 * so a hostile server cannot exhaust the extension host memory.
	 */
	readText(maxBytes: number): Promise<string>;
}

/** Raised when a response body exceeds the accepted byte budget. */
export class SyncResponseTooLargeError extends Error {
	constructor() {
		super('The sync server response was too large.');
		this.name = 'SyncResponseTooLargeError';
	}
}

/** Minimal structural view of the host `Response` used by the default fetch adapter. */
interface HostResponse {
	readonly status: number;
	readonly headers: { get(name: string): string | null };
	readonly body: {
		getReader(): {
			read(): Promise<{ done: boolean; value?: Uint8Array }>;
			cancel(reason?: unknown): Promise<void>;
			releaseLock(): void;
		};
	} | null;
	text(): Promise<string>;
}

export type SyncFetch = (
	input: string,
	init: {
		readonly method: string;
		readonly headers: Readonly<Record<string, string>>;
		readonly body?: string;
		readonly signal: AbortSignal;
		readonly redirect: 'error';
		readonly credentials: 'omit';
	},
) => Promise<SyncFetchResponse>;

export interface SyncHttpClientOptions {
	readonly server: CanonicalServerUrl;
	/**
	 * Canonical origin this request is allowed to send the stored key to. Use `server.origin` for
	 * the bind bootstrap; stored-key operations pass the committed `boundOrigin` from state.
	 */
	readonly expectedOrigin: string | undefined;
	readonly fetchImpl?: SyncFetch;
	readonly timeoutMs?: number;
	readonly maxRetries?: number;
	readonly retryBaseDelayMs?: number;
	readonly now?: () => number;
	readonly sleep?: (milliseconds: number) => Promise<void>;
	readonly httpProxy?: () => unknown;
	readonly environment?: NodeJS.ProcessEnv;
}

export interface SyncHttpClient {
	get(apiKey: string, path: string): Promise<unknown>;
	post(apiKey: string, path: string, body: unknown): Promise<unknown>;
	/** GET without an Authorization header for public endpoints such as the config probe. */
	getPublic(path: string): Promise<unknown>;
}

export interface SyncHttpErrorOptions {
	readonly code: AppErrorCode;
	readonly message?: string;
	readonly hint?: string;
	readonly traceId?: string;
	readonly retryAfterMs?: number;
	readonly httpStatus?: number;
	readonly serverCode?: string;
}

/** Structured HTTP failure that keeps safe status/trace metadata without leaking payload text. */
export class SyncHttpError extends AppError {
	readonly httpStatus?: number;
	readonly serverCode?: string;

	constructor(options: SyncHttpErrorOptions) {
		super({
			code: options.code,
			message: options.message ?? FIXED_ERROR_TEXT[options.code] ?? 'The sync request failed.',
			hint: options.hint,
			traceId: options.traceId,
			retryAfterMs: options.retryAfterMs,
		});
		this.name = 'SyncHttpError';
		this.httpStatus = options.httpStatus;
		this.serverCode = options.serverCode;
	}
}

export function isDeviceUnknownError(error: unknown): error is SyncHttpError {
	return error instanceof SyncHttpError && error.httpStatus === 404 && error.serverCode === 'COMMON_002';
}

export function proxyConfigurationIssue(
	httpProxy: unknown,
	environment: NodeJS.ProcessEnv = process.env,
): string | undefined {
	if (typeof httpProxy === 'string' && httpProxy.trim().length > 0) {
		return 'Proxy configuration is not supported for cloud sync.';
	}
	for (const key of PROXY_ENVIRONMENT_KEYS) {
		const value = environment[key];
		if (typeof value === 'string' && value.trim().length > 0) {
			return 'Proxy configuration is not supported for cloud sync.';
		}
	}
	return undefined;
}

function configError(message: string, hint?: string): SyncHttpError {
	return new SyncHttpError({ code: 'CONFIG_INVALID', message, hint });
}

function notBoundError(message: string, hint?: string): SyncHttpError {
	return new SyncHttpError({ code: 'SYNC_NOT_BOUND', message, hint });
}

function proxyUnsupportedError(message: string, hint?: string): SyncHttpError {
	return new SyncHttpError({ code: 'SYNC_PROXY_UNSUPPORTED', message, hint });
}

function networkError(): SyncHttpError {
	return new SyncHttpError({
		code: 'SYNC_NETWORK',
		message: 'The sync server could not be reached.',
		hint: 'Check the server URL and network connection, then try again.',
	});
}

function serverError(httpStatus: number, serverCode?: string, traceId?: string): SyncHttpError {
	return new SyncHttpError({
		code: 'SYNC_SERVER',
		httpStatus,
		...(serverCode === undefined ? {} : { serverCode }),
		...(traceId === undefined ? {} : { traceId }),
	});
}

function rateLimitedError(
	httpStatus: number,
	serverCode: string | undefined,
	traceId: string | undefined,
	retryAfterMs: number | undefined,
): SyncHttpError {
	return new SyncHttpError({
		code: 'SYNC_RATE_LIMITED',
		httpStatus,
		...(serverCode === undefined ? {} : { serverCode }),
		...(traceId === undefined ? {} : { traceId }),
		...(retryAfterMs === undefined ? {} : { retryAfterMs: boundDelay(retryAfterMs) }),
	});
}

function boundDelay(value: number): number {
	const rounded = Math.max(0, Math.ceil(value));
	return Math.min(rounded, MAX_TIMER_DELAY_MS);
}

function safeTraceId(value: unknown): string | undefined {
	return typeof value === 'string' && TRACE_ID_PATTERN.test(value) ? value : undefined;
}

function safeServerCode(value: unknown): string | undefined {
	return typeof value === 'string' && SERVER_CODE_PATTERN.test(value) ? value : undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

interface ErrorEnvelopeInfo {
	readonly serverCode?: string;
	readonly traceId?: string;
	readonly retryAfter?: string;
}

function parseErrorEnvelope(payload: unknown): ErrorEnvelopeInfo {
	if (!isPlainRecord(payload)) {
		return {};
	}
	const data = isPlainRecord(payload.data) ? payload.data : undefined;
	const code = safeServerCode(payload.code) ?? safeServerCode(data?.code);
	const traceId = safeTraceId(payload.traceId) ?? safeTraceId(data?.traceId);
	const flatRetryAfter = typeof payload.retryAfter === 'string' ? payload.retryAfter : undefined;
	const nestedRetryAfter = typeof data?.retryAfter === 'string' ? data.retryAfter : undefined;
	const retryAfter = flatRetryAfter ?? nestedRetryAfter;
	return {
		...(code === undefined ? {} : { serverCode: code }),
		...(traceId === undefined ? {} : { traceId }),
		...(retryAfter === undefined ? {} : { retryAfter }),
	};
}

function parseDelayFromHeader(raw: string | null): number | undefined {
	if (raw === null) {
		return undefined;
	}
	const trimmed = raw.trim();
	if (!/^\d+$/.test(trimmed)) {
		return undefined;
	}
	const seconds = Number(trimmed);
	if (!Number.isSafeInteger(seconds) || seconds < 0) {
		return undefined;
	}
	const milliseconds = seconds * 1_000;
	return Number.isFinite(milliseconds) ? milliseconds : undefined;
}

/** Parses a strictly shaped ISO-8601 instant; impossible calendar dates are rejected. */
function parseIsoInstant(value: string): number | undefined {
	const match = ISO_INSTANT_PATTERN.exec(value);
	if (match === null) {
		return undefined;
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const hour = Number(match[4]);
	const minute = Number(match[5]);
	const second = Number(match[6]);
	if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
		return undefined;
	}
	const probe = new Date(Date.UTC(year, month - 1, day));
	if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
		return undefined;
	}
	let offsetMinutes = 0;
	const zone = match[8];
	if (zone !== 'Z') {
		const sign = zone.startsWith('-') ? -1 : 1;
		const offsetHours = Number(zone.slice(1, 3));
		const offsetRemaining = Number(zone.slice(4, 6));
		if (offsetHours > 23 || offsetRemaining > 59) {
			return undefined;
		}
		offsetMinutes = sign * (offsetHours * 60 + offsetRemaining);
	}
	const milliseconds = match[7] === undefined ? 0 : Number(match[7].slice(0, 3).padEnd(3, '0'));
	return Date.UTC(year, month - 1, day, hour, minute, second, milliseconds) - offsetMinutes * 60_000;
}

function parseDelayFromBody(retryAfter: string | undefined, nowMs: number): number | undefined {
	if (retryAfter === undefined) {
		return undefined;
	}
	const timestamp = parseIsoInstant(retryAfter);
	if (timestamp === undefined) {
		return undefined;
	}
	const delay = timestamp - nowMs;
	return Number.isFinite(delay) && delay >= 0 ? delay : undefined;
}

function explicitRetryDelay(
	headerValue: string | null,
	bodyRetryAfter: string | undefined,
	nowMs: number,
): number | undefined {
	const fromHeader = parseDelayFromHeader(headerValue);
	if (fromHeader !== undefined) {
		return fromHeader;
	}
	return parseDelayFromBody(bodyRetryAfter, nowMs);
}

function retryableStatus(status: number, serverCode: string | undefined): boolean {
	if (status === 429) {
		return true;
	}
	if (status === 403 && serverCode === 'AUTH_004') {
		return true;
	}
	return status >= 500 && status <= 599;
}

function mapHttpFailure(
	status: number,
	serverCode: string | undefined,
	traceId: string | undefined,
	retryAfterMs: number | undefined,
): SyncHttpError {
	if (status === 401 || status === 403) {
		if (status === 403 && serverCode === 'AUTH_004') {
			return rateLimitedError(status, serverCode, traceId, retryAfterMs);
		}
		return new SyncHttpError({
			code: 'SYNC_AUTH_FAILED',
			httpStatus: status,
			...(serverCode === undefined ? {} : { serverCode }),
			...(traceId === undefined ? {} : { traceId }),
		});
	}
	if (status === 409 && serverCode === 'DEVICE_001') {
		return new SyncHttpError({
			code: 'SYNC_DEVICE_CONFLICT',
			httpStatus: status,
			serverCode,
			...(traceId === undefined ? {} : { traceId }),
		});
	}
	if (status === 429) {
		return rateLimitedError(status, serverCode, traceId, retryAfterMs);
	}
	return serverError(status, serverCode, traceId);
}

function parseSuccessEnvelope(payload: unknown): unknown {
	if (!isPlainRecord(payload) || payload.success !== true || !('data' in payload)) {
		throw serverError(200);
	}
	return payload.data;
}

function normalizePositiveNumber(value: number | undefined, fallback: number): number {
	return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function normalizeRetries(value: number | undefined): number {
	if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
		return DEFAULT_MAX_RETRIES;
	}
	return Math.min(Math.floor(value), 10);
}

function defaultSleep(milliseconds: number): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, milliseconds);
		timer.unref();
	});
}

/** Reads a host response body with a hard byte budget; oversized bodies abort the stream. */
async function readBoundedText(response: HostResponse, maxBytes: number): Promise<string> {
	const declared = response.headers.get('content-length');
	if (declared !== null) {
		const size = Number(declared);
		if (Number.isFinite(size) && size > maxBytes) {
			throw new SyncResponseTooLargeError();
		}
	}
	const body = response.body;
	if (body === null) {
		const text = await response.text();
		if (Buffer.byteLength(text, 'utf8') > maxBytes) {
			throw new SyncResponseTooLargeError();
		}
		return text;
	}
	const reader = body.getReader();
	const decoder = new TextDecoder('utf-8');
	let received = 0;
	let text = '';
	try {
		for (;;) {
			const chunk = await reader.read();
			if (chunk.done) {
				break;
			}
			if (chunk.value === undefined) {
				continue;
			}
			received += chunk.value.byteLength;
			if (received > maxBytes) {
				await reader.cancel('Response body exceeds the accepted size.');
				throw new SyncResponseTooLargeError();
			}
			text += decoder.decode(chunk.value, { stream: true });
		}
	} finally {
		reader.releaseLock();
	}
	return text + decoder.decode();
}

function defaultFetch(): SyncFetch {
	const candidate = (globalThis as { fetch?: unknown }).fetch;
	if (typeof candidate !== 'function') {
		throw new Error('Host fetch is not available.');
	}
	const hostFetch = candidate as (
		input: string,
		init: {
			method: string;
			headers: Record<string, string>;
			body?: string;
			signal: AbortSignal;
			redirect: 'error';
			credentials: 'omit';
		},
	) => Promise<HostResponse>;
	return async (input, init) => {
		const response = await hostFetch(input, init);
		return {
			status: response.status,
			headers: { get: (name) => response.headers.get(name) },
			readText: async (maxBytes) => await readBoundedText(response, maxBytes),
		};
	};
}

/** Single typed HTTP boundary; all sync networking must pass through this client. */
export function createSyncHttpClient(options: SyncHttpClientOptions): SyncHttpClient {
	const timeoutMs = normalizePositiveNumber(options.timeoutMs, DEFAULT_TIMEOUT_MS);
	const maxRetries = normalizeRetries(options.maxRetries);
	const retryBaseDelayMs = normalizePositiveNumber(options.retryBaseDelayMs, DEFAULT_RETRY_BASE_DELAY_MS);
	const now = options.now ?? (() => Date.now());
	const sleep = options.sleep ?? defaultSleep;
	const fetchImpl = options.fetchImpl ?? defaultFetch();
	const environment = options.environment ?? process.env;

	const assertOriginAndProxy = (): void => {
		if (options.expectedOrigin === undefined || options.expectedOrigin !== options.server.origin) {
			throw notBoundError(
				'The sync API key is not bound to this server origin.',
				'Bind the API key again for the configured server URL.',
			);
		}
		const proxyIssue = proxyConfigurationIssue(options.httpProxy?.(), environment);
		if (proxyIssue !== undefined) {
			throw proxyUnsupportedError(
				proxyIssue,
				'Clear http.proxy and proxy environment variables, then try again.',
			);
		}
	};

	/**
	 * Runs one attempt: the request and the bounded body read share one timeout window and one
	 * abort controller, so a stalled body cannot hang the command or leak the socket.
	 */
	const performAttempt = async (
		url: string,
		request: { method: string; headers: Record<string, string>; body?: string },
	): Promise<{ status: number; headers: { get(name: string): string | null }; text: string }> => {
		const controller = new AbortController();
		let timer: NodeJS.Timeout | undefined;
		try {
			const timeout = new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => {
					controller.abort();
					reject(new Error('timeout'));
				}, timeoutMs);
				timer.unref();
			});
			const responsePromise = fetchImpl(url, {
				method: request.method,
				headers: request.headers,
				signal: controller.signal,
				redirect: 'error',
				credentials: 'omit',
				...(request.body === undefined ? {} : { body: request.body }),
			});
			const response = await Promise.race([responsePromise, timeout]);
			let text: string;
			try {
				text = await Promise.race([response.readText(MAX_RESPONSE_BYTES), timeout]);
			} catch (error: unknown) {
				if (error instanceof SyncResponseTooLargeError) {
					throw serverError(response.status);
				}
				throw error;
			}
			// Independent of transport compliance: never accept a body over the byte budget.
			if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
				throw serverError(response.status);
			}
			return { status: response.status, headers: response.headers, text };
		} finally {
			if (timer !== undefined) {
				clearTimeout(timer);
			}
			controller.abort();
		}
	};

	const request = async (
		method: 'GET' | 'POST',
		apiKey: string | undefined,
		path: string,
		body?: unknown,
	): Promise<unknown> => {
		assertOriginAndProxy();
		if (!PATH_PATTERN.test(path) || path.includes('..') || path.includes('//')) {
			throw configError('The sync endpoint path is invalid.');
		}
		const headers: Record<string, string> = {
			Accept: 'application/json',
		};
		if (apiKey !== undefined) {
			headers.Authorization = `Bearer ${apiKey}`;
		}
		let serialized: string | undefined;
		if (method === 'POST') {
			headers['Content-Type'] = 'application/json';
			try {
				serialized = JSON.stringify(body === undefined ? {} : body);
			} catch {
				throw configError('The sync request could not be serialized.');
			}
			if (typeof serialized !== 'string') {
				throw configError('The sync request could not be serialized.');
			}
		}
		const url = `${options.server.baseUrl}${path}`;
		const maxAttempts = maxRetries + 1;
		for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
			if (attempt > 0) {
				assertOriginAndProxy();
			}
			let attemptResult: { status: number; headers: { get(name: string): string | null }; text: string };
			try {
				attemptResult = await performAttempt(url, { method, headers, ...(serialized === undefined ? {} : { body: serialized }) });
			} catch (error: unknown) {
				if (error instanceof SyncHttpError) {
					throw error;
				}
				if (attempt < maxRetries) {
					const delay = Math.min(MAX_RETRY_DELAY_MS, retryBaseDelayMs * 2 ** attempt);
					await sleep(delay);
					continue;
				}
				throw networkError();
			}
			const response = attemptResult;
			const text = attemptResult.text;
			if (response.status >= 200 && response.status <= 299) {
				let payload: unknown;
				try {
					payload = JSON.parse(text);
				} catch {
					throw serverError(response.status);
				}
				return parseSuccessEnvelope(payload);
			}
			let payload: unknown;
			try {
				payload = JSON.parse(text);
			} catch {
				payload = undefined;
			}
			const info = parseErrorEnvelope(payload);
			const nowMs = now();
			const explicit = explicitRetryDelay(
				response.headers.get('retry-after'),
				info.retryAfter,
				nowMs,
			);
			const delayIsRateSignal =
				response.status === 429 || (response.status === 403 && info.serverCode === 'AUTH_004');
			const errorForStatus = mapHttpFailure(
				response.status,
				info.serverCode,
				info.traceId,
				delayIsRateSignal ? explicit : undefined,
			);
			if (retryableStatus(response.status, info.serverCode) && attempt < maxRetries) {
				if (delayIsRateSignal && explicit !== undefined && explicit > MAX_RETRY_DELAY_MS) {
					throw errorForStatus;
				}
				const delay = delayIsRateSignal && explicit !== undefined
					? explicit
					: Math.min(MAX_RETRY_DELAY_MS, retryBaseDelayMs * 2 ** attempt);
				if (delay > MAX_RETRY_DELAY_MS) {
					throw errorForStatus;
				}
				await sleep(delay);
				continue;
			}
			throw errorForStatus;
		}
		throw networkError();
	};

	return {
		get: (apiKey, path) => request('GET', apiKey, path),
		post: (apiKey, path, body) => request('POST', apiKey, path, body),
		getPublic: (path) => request('GET', undefined, path),
	};
}

/** Convenience for callers that hold a raw URL string; returns the canonical server or throws. */
export function requireCanonicalServerUrl(raw: string): CanonicalServerUrl {
	const result = canonicalizeServerUrl(raw);
	if (!result.ok) {
		throw configError('The sync server URL is invalid.', `${result.reason} Check the sync.serverUrl setting.`);
	}
	return result.value;
}
