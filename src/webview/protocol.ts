import { APP_ERROR_CODES, type AppErrorCode } from '../common/errors';
import type { StatsSnapshot } from '../stats/models';
import { parseStatsSnapshot } from '../stats/view-snapshot';

/** Messages the webview may send to the extension. */
export type WebviewRequestMessage = { readonly type: 'ready' } | { readonly type: 'refresh' };

/** Messages the extension may send to the webview. */
export type ExtensionToWebviewMessage =
	| { readonly type: 'loading' }
	| { readonly type: 'snapshot'; readonly snapshot: StatsSnapshot; readonly generatedAtMs: number }
	| { readonly type: 'error'; readonly code: AppErrorCode; readonly message: string };

export const MAX_ERROR_MESSAGE_LENGTH = 300;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const KNOWN_CODES: ReadonlySet<string> = new Set(APP_ERROR_CODES);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
	const actual = Object.keys(record);
	return actual.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(record, key));
}

/** Validates a webview request strictly: exactly `{type: 'ready' | 'refresh'}`, else null. */
export function parseWebviewMessage(value: unknown): WebviewRequestMessage | null {
	if (!isPlainRecord(value) || !hasExactKeys(value, ['type'])) {
		return null;
	}
	if (value.type === 'ready') {
		return { type: 'ready' };
	}
	if (value.type === 'refresh') {
		return { type: 'refresh' };
	}
	return null;
}

/**
 * Validates an extension message strictly (fail-closed): unknown/prototype keys, non-plain
 * prototypes, out-of-range numbers, malformed snapshots or error fields return null.
 */
export function parseExtensionMessage(value: unknown): ExtensionToWebviewMessage | null {
	if (!isPlainRecord(value) || typeof value.type !== 'string') {
		return null;
	}
	if (value.type === 'loading') {
		return hasExactKeys(value, ['type']) ? { type: 'loading' } : null;
	}
	if (value.type === 'snapshot') {
		if (!hasExactKeys(value, ['type', 'snapshot', 'generatedAtMs'])) {
			return null;
		}
		const generatedAtMs = value.generatedAtMs;
		if (
			typeof generatedAtMs !== 'number' ||
			!Number.isSafeInteger(generatedAtMs) ||
			generatedAtMs < 0
		) {
			return null;
		}
		const snapshot = parseStatsSnapshot(value.snapshot);
		return snapshot === null ? null : { type: 'snapshot', snapshot, generatedAtMs };
	}
	if (value.type === 'error') {
		if (!hasExactKeys(value, ['type', 'code', 'message'])) {
			return null;
		}
		const code = value.code;
		const message = value.message;
		if (
			typeof code !== 'string' ||
			!KNOWN_CODES.has(code) ||
			typeof message !== 'string' ||
			message.length === 0 ||
			message.length > MAX_ERROR_MESSAGE_LENGTH ||
			CONTROL_CHARS.test(message)
		) {
			return null;
		}
		return { type: 'error', code: code as AppErrorCode, message };
	}
	return null;
}
