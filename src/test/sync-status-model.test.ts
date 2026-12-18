import * as assert from 'assert';
import { APP_ERROR_CODES, type AppErrorCode } from '../common/errors';
import { isTerminalSyncError } from '../sync/error-classification';
import { describeSyncStatus, type SyncStatusInput } from '../ui/sync-status-model';

const LAST_SYNC = '2026-12-19T09:08:07';

function input(overrides: Partial<SyncStatusInput> = {}): SyncStatusInput {
	return {
		syncEnabled: true,
		bound: true,
		...overrides,
	};
}

suite('Sync status model', () => {
	test('should report disabled when sync is turned off', () => {
		const summary = describeSyncStatus(input({ syncEnabled: false, bound: false }));
		assert.deepStrictEqual(summary, {
			kind: 'disabled',
			tooltipLine: 'Sync: disabled',
			statusLine: 'Sync status: disabled.',
			deviceState: 'not-registered',
		});
		assert.ok(!('lastSyncAt' in summary));
		assert.ok(!('error' in summary));

		const other = describeSyncStatus(input({ syncEnabled: false, bound: true, lastSyncAt: LAST_SYNC }));
		assert.strictEqual(other.kind, 'disabled');
		assert.strictEqual(other.tooltipLine, 'Sync: disabled');
		assert.strictEqual(other.statusLine, 'Sync status: disabled.');
		assert.strictEqual(other.deviceState, 'registered');
		assert.strictEqual(other.lastSyncAt, LAST_SYNC);
	});

	test('should report not configured when unbound', () => {
		const summary = describeSyncStatus(input({ bound: false }));
		assert.deepStrictEqual(summary, {
			kind: 'unbound',
			tooltipLine: 'Sync: not configured',
			statusLine: 'Sync status: not configured. Set the server URL and bind an API key.',
			deviceState: 'not-registered',
		});
	});

	test('should report up to date with and without a valid last sync', () => {
		const withoutSync = describeSyncStatus(input());
		assert.deepStrictEqual(withoutSync, {
			kind: 'ok',
			tooltipLine: 'Sync: up to date',
			statusLine: 'Sync status: up to date.',
			deviceState: 'registered',
		});

		const withSync = describeSyncStatus(input({ lastSyncAt: LAST_SYNC }));
		assert.deepStrictEqual(withSync, {
			kind: 'ok',
			tooltipLine: `Sync: up to date · Last sync: ${LAST_SYNC}`,
			statusLine: `Sync status: up to date. Last sync: ${LAST_SYNC}.`,
			deviceState: 'registered',
			lastSyncAt: LAST_SYNC,
		});
	});

	test('should derive retrying status and messages from the public table', () => {
		const summary = describeSyncStatus(
			input({
				lastSyncAt: LAST_SYNC,
				lastError: { code: 'SYNC_NETWORK', traceId: 'trace-42' },
			}),
		);
		assert.deepStrictEqual(summary, {
			kind: 'retrying',
			tooltipLine: `Sync: retrying after an error · Last sync: ${LAST_SYNC}`,
			statusLine: `Sync status: retrying. Could not reach the sync server. Check the server URL and network connection. Last sync: ${LAST_SYNC}.`,
			deviceState: 'registered',
			lastSyncAt: LAST_SYNC,
			error: {
				code: 'SYNC_NETWORK',
				message: 'Could not reach the sync server. Check the server URL and network connection.',
				traceId: 'trace-42',
			},
		});

		const withoutSync = describeSyncStatus(input({ lastError: { code: 'SYNC_RATE_LIMITED' } }));
		assert.strictEqual(withoutSync.tooltipLine, 'Sync: retrying after an error');
		assert.strictEqual(
			withoutSync.statusLine,
			'Sync status: retrying. The sync server is rate limiting requests. Wait and try again.',
		);
		assert.deepStrictEqual(withoutSync.error, {
			code: 'SYNC_RATE_LIMITED',
			message: 'The sync server is rate limiting requests. Wait and try again.',
		});
	});

	test('should report action required for terminal sync errors', () => {
		for (const code of [
			'SYNC_REQUEST_REJECTED',
			'SYNC_AUTH_FAILED',
			'SYNC_DEVICE_CONFLICT',
			'SYNC_DEVICE_REVOKED',
			'SYNC_NOT_BOUND',
			'SYNC_INVALID_KEY',
			'SYNC_PROXY_UNSUPPORTED',
			'SYNC_RECOVERY_REQUIRED',
			'SYNC_NOT_CONFIGURED',
		] as const) {
			const summary = describeSyncStatus(input({ lastError: { code } }));
			assert.strictEqual(summary.kind, 'failed', code);
			assert.strictEqual(summary.tooltipLine, 'Sync: action required', code);
			assert.ok(summary.statusLine.startsWith('Sync status: action required. '), code);
			assert.strictEqual(summary.error?.code, code, code);
			assert.ok(summary.error?.message.length, code);
		}

		const failed = describeSyncStatus(
			input({
				lastSyncAt: LAST_SYNC,
				lastError: { code: 'SYNC_AUTH_FAILED', traceId: 'safe-trace' },
			}),
		);
		assert.strictEqual(failed.statusLine, `Sync status: action required. The sync API key is invalid, expired, revoked, or missing the required scope. Create a new key and bind it. Last sync: ${LAST_SYNC}.`);
		assert.strictEqual(failed.tooltipLine, `Sync: action required · Last sync: ${LAST_SYNC}`);
	});

	test('should mark the device revoked only when bound and the last error is device revoked', () => {
		const revoked = describeSyncStatus(input({ lastError: { code: 'SYNC_DEVICE_REVOKED' } }));
		assert.strictEqual(revoked.kind, 'failed');
		assert.strictEqual(revoked.deviceState, 'revoked');

		const unbound = describeSyncStatus(
			input({ bound: false, lastError: { code: 'SYNC_DEVICE_REVOKED' } }),
		);
		assert.strictEqual(unbound.kind, 'unbound');
		assert.strictEqual(unbound.deviceState, 'not-registered');

		const otherError = describeSyncStatus(input({ lastError: { code: 'SYNC_SERVER' } }));
		assert.strictEqual(otherError.deviceState, 'registered');
	});

	test('should reject invalid or impossible last sync timestamps', () => {
		for (const invalid of [
			'2026-12-19T09:08',
			'2026-12-19T09:08:07.123',
			'2026-12-19 09:08:07',
			'2026-12-19T09:08:07Z',
			'2026-02-30T10:00:00',
			'2026-13-01T00:00:00',
			'2026-12-19T23:60:00',
			'2026-12-19T23:59:60',
			'not a date',
			'',
		]) {
			const summary = describeSyncStatus(input({ lastSyncAt: invalid }));
			assert.ok(!('lastSyncAt' in summary), invalid);
			assert.strictEqual(summary.tooltipLine, 'Sync: up to date', invalid);
			assert.strictEqual(summary.statusLine, 'Sync status: up to date.', invalid);
		}
		const leap = describeSyncStatus(input({ lastSyncAt: '2024-02-29T00:00:00' }));
		assert.strictEqual(leap.lastSyncAt, '2024-02-29T00:00:00');
		assert.strictEqual(leap.tooltipLine, 'Sync: up to date · Last sync: 2024-02-29T00:00:00');
	});

	test('should sanitize unknown codes and unsafe trace ids without leaking raw text', () => {
		const tampered = {
			code: 'NOT_A_CODE',
			traceId: 'bad trace id',
			message: 'RAW_MESSAGE_SENTINEL',
			staticUserMessage: 'STATIC_SENTINEL',
		} as unknown as NonNullable<SyncStatusInput['lastError']>;
		const summary = describeSyncStatus(input({ lastError: tampered }));
		assert.strictEqual(summary.kind, 'retrying');
		assert.deepStrictEqual(summary.error, {
			code: 'UNKNOWN',
			message: 'Code Time Tracker could not complete the request.',
		});
		assert.strictEqual(summary.statusLine, 'Sync status: retrying. Code Time Tracker could not complete the request.');
		const serialized = JSON.stringify(summary);
		assert.ok(!serialized.includes('RAW_MESSAGE_SENTINEL'));
		assert.ok(!serialized.includes('STATIC_SENTINEL'));
		assert.ok(!serialized.includes('bad trace id'));

		const longTrace = describeSyncStatus(
			input({ lastError: { code: 'SYNC_SERVER', traceId: 't'.repeat(65) } }),
		);
		assert.ok(longTrace.error);
		assert.ok(!('traceId' in longTrace.error));

		const safeTrace = describeSyncStatus(
			input({ lastError: { code: 'SYNC_SERVER', traceId: 'abc-123_unsafe' } }),
		);
		assert.ok(safeTrace.error);
		assert.ok(!('traceId' in safeTrace.error));

		const hyphenTrace = describeSyncStatus(
			input({ lastError: { code: 'SYNC_SERVER', traceId: 'abc-123' } }),
		);
		assert.strictEqual(hyphenTrace.error?.traceId, 'abc-123');
	});

	test('should classify exactly the documented terminal sync codes', () => {
		const terminal = new Set<string>([
			'SYNC_REQUEST_REJECTED',
			'SYNC_AUTH_FAILED',
			'SYNC_DEVICE_CONFLICT',
			'SYNC_DEVICE_REVOKED',
			'SYNC_NOT_BOUND',
			'SYNC_INVALID_KEY',
			'SYNC_PROXY_UNSUPPORTED',
			'SYNC_RECOVERY_REQUIRED',
			'SYNC_NOT_CONFIGURED',
		]);
		for (const code of APP_ERROR_CODES) {
			assert.strictEqual(isTerminalSyncError({ code }), terminal.has(code), code);
		}
	});
});
