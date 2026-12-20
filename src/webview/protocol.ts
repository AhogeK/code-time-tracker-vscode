/**
 * Wire contract between the extension host and the statistics webview: the message shapes, their
 * fail-closed parsing, and the project filter vocabulary both sides share.
 */
import { APP_ERROR_CODES, type AppErrorCode } from '../common/errors';
import { MAX_PROJECT_NAME_LENGTH } from '../common/project-name';
import type { StatsSnapshot } from '../stats/models';
import { parseStatsSnapshot } from '../stats/view-snapshot';

/** Messages the webview may send to the extension. */
export type WebviewRequestMessage =
	| { readonly type: 'ready' }
	| { readonly type: 'refresh' }
	| { readonly type: 'filter'; readonly projectName: string | null };

/** Messages the extension may send to the webview. */
export type ExtensionToWebviewMessage =
	| { readonly type: 'loading' }
	| { readonly type: 'theme' }
	| {
			readonly type: 'snapshot';
			readonly snapshot: StatsSnapshot;
			readonly generatedAtMs: number;
			readonly projectName: string | null;
	  }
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

/**
 * Validates and normalizes a project filter value shared by both message directions: the value is
 * trimmed, and values that are empty after trimming, longer than 255 characters or contain control
 * characters are rejected. Returns the normalized project name, `null` when the filter is cleared
 * and `undefined` when the value is not a valid filter, so an invalid value is never mistaken for
 * a cleared one.
 */
export function normalizeProjectFilter(value: unknown): string | null | undefined {
	if (value === null) {
		return null;
	}
	if (typeof value !== 'string') {
		return undefined;
	}
	const trimmed = value.trim();
	if (
		trimmed.length === 0 ||
		trimmed.length > MAX_PROJECT_NAME_LENGTH ||
		CONTROL_CHARS.test(trimmed)
	) {
		return undefined;
	}
	return trimmed;
}

/** Validates a webview request strictly, else null. */
export function parseWebviewMessage(value: unknown): WebviewRequestMessage | null {
	if (!isPlainRecord(value) || typeof value.type !== 'string') {
		return null;
	}
	if (value.type === 'ready') {
		return hasExactKeys(value, ['type']) ? { type: 'ready' } : null;
	}
	if (value.type === 'refresh') {
		return hasExactKeys(value, ['type']) ? { type: 'refresh' } : null;
	}
	if (value.type === 'filter') {
		if (!hasExactKeys(value, ['type', 'projectName'])) {
			return null;
		}
		const projectName = normalizeProjectFilter(value.projectName);
		return projectName === undefined ? null : { type: 'filter', projectName };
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
	if (value.type === 'theme') {
		return hasExactKeys(value, ['type']) ? { type: 'theme' } : null;
	}
	if (value.type === 'snapshot') {
		if (!hasExactKeys(value, ['type', 'snapshot', 'generatedAtMs', 'projectName'])) {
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
		const projectName = normalizeProjectFilter(value.projectName);
		if (projectName === undefined) {
			return null;
		}
		const snapshot = parseStatsSnapshot(value.snapshot);
		return snapshot === null
			? null
			: { type: 'snapshot', snapshot, generatedAtMs, projectName };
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
