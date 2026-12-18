import * as assert from 'assert';
import {
	MAX_DIAGNOSTIC_LOG_LINES,
	MAX_DIAGNOSTICS_CHARS,
	buildDiagnosticsReport,
	type DiagnosticsInput,
} from '../common/diagnostics';
import type { AppErrorCode } from '../common/errors';
import type { LogRecord } from '../common/logger';

const FIXED_NOW = (): Date => new Date('2026-12-19T10:11:12.000Z');
const SYNTHETIC_UUID = ['01234567', '89ab', '4cde', '8f01', '23456789abcd'].join('-');

function baseInput(overrides: Partial<DiagnosticsInput> = {}): DiagnosticsInput {
	return {
		extensionVersion: '0.9.0',
		vscodeVersion: '1.137.0',
		osDescription: 'darwin 27.3.0',
		storage: { status: 'ready' },
		sync: {
			enabled: true,
			bound: true,
			serverConfigured: true,
			lastSyncAt: '2026-12-19T09:08:07',
			cursorResetPending: false,
			pendingBinding: 'none',
			pendingReplay: false,
			deviceState: 'registered',
		},
		logRecords: [],
		now: FIXED_NOW,
		...overrides,
	};
}

function logRecord(index: number, message: string, overrides: Partial<LogRecord> = {}): LogRecord {
	return {
		level: 'info',
		at: '2026-12-19T10:00:00.000Z',
		message: `entry-${String(index).padStart(3, '0')} ${message}`,
		...overrides,
	};
}

suite('Diagnostics report', () => {
	test('should render the exact stable report format', () => {
		const report = buildDiagnosticsReport(
			baseInput({
				extensionVersion: ' 0.9.0 ',
				osDescription: ' darwin 27.3.0 ',
				storage: { status: 'failed', code: 'DATABASE_ERROR' },
				sync: {
					enabled: true,
					bound: true,
					serverConfigured: true,
					lastSyncAt: '2026-12-19T09:08:07',
					lastError: { code: 'SYNC_SERVER', traceId: '0123456789abcdef0123456789abcdef' },
					cursorResetPending: true,
					pendingBinding: 'valid',
					pendingReplay: true,
					deviceState: 'registered',
				},
				logRecords: [
					{ level: 'debug', at: '2026-12-19T10:00:00.000Z', message: 'Activity recorded.' },
					{ level: 'warn', at: 'not-a-timestamp', message: 'No timestamp here.' },
				],
			}),
		);

		const expected = [
			'Code Time Tracker Diagnostics',
			'Generated: 2026-12-19T10:11:12.000Z',
			'Extension: 0.9.0',
			'VS Code: 1.137.0',
			'OS: darwin 27.3.0',
			'Storage: failed (DATABASE_ERROR)',
			'',
			'Sync',
			'Enabled: yes',
			'Bound: yes',
			'Server URL configured: yes',
			'Device: registered',
			'Last sync: 2026-12-19T09:08:07',
			'Last error: SYNC_SERVER traceId=0123456789abcdef0123456789abcdef - The sync server returned an error. Try again later.',
			'Cursor reset pending: yes',
			'Pending binding journal: valid',
			'Pending replay: yes',
			'',
			'Recent logs (2 of 2):',
			'[debug] 2026-12-19T10:00:00.000Z Activity recorded.',
			'[warn] No timestamp here.',
		].join('\n');
		assert.strictEqual(report, expected);
	});

	test('should render empty logs and no-error defaults without a truncation marker', () => {
		const report = buildDiagnosticsReport(
			baseInput({
				storage: { status: 'disabled' },
				sync: {
					enabled: false,
					bound: false,
					serverConfigured: false,
					cursorResetPending: false,
					pendingBinding: 'none',
					pendingReplay: false,
					deviceState: 'not-registered',
				},
			}),
		);
		assert.ok(report.includes('Storage: disabled\n'));
		assert.ok(report.includes('Enabled: no\n'));
		assert.ok(report.includes('Bound: no\n'));
		assert.ok(report.includes('Server URL configured: no\n'));
		assert.ok(report.includes('Device: not-registered\n'));
		assert.ok(report.includes('Last sync: never\n'));
		assert.ok(report.includes('Last error: none\n'));
		assert.ok(report.endsWith('Recent logs (0 of 0):'));
		assert.ok(!report.includes('... (logs truncated)'));
	});

	test('should default the generated timestamp to the current clock', () => {
		const input = baseInput();
		const withoutNow = { ...input, now: undefined };
		const report = buildDiagnosticsReport(withoutNow);
		assert.match(report, /^Generated: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/m);
	});

	test('should derive the last-error message from the public table and ignore tampered text', () => {
		const tampered = {
			code: 'SYNC_AUTH_FAILED',
			traceId: 'trace-1',
			message: 'RAW_MESSAGE_SENTINEL',
			staticUserMessage: 'STATIC_MESSAGE_SENTINEL',
			hint: 'HINT_SENTINEL',
		} as unknown as NonNullable<DiagnosticsInput['sync']['lastError']>;
		const report = buildDiagnosticsReport(
			baseInput({
				sync: {
					...baseInput().sync,
					lastError: tampered,
				},
			}),
		);
		assert.ok(
			report.includes(
				'Last error: SYNC_AUTH_FAILED traceId=trace-1 - The sync API key is invalid, expired, revoked, or missing the required scope. Create a new key and bind it.',
			),
		);
		assert.ok(!report.includes('RAW_MESSAGE_SENTINEL'));
		assert.ok(!report.includes('STATIC_MESSAGE_SENTINEL'));
		assert.ok(!report.includes('HINT_SENTINEL'));
	});

	test('should sanitize invalid codes, trace ids and local timestamps', () => {
		const report = buildDiagnosticsReport(
			baseInput({
				sync: {
					...baseInput().sync,
					lastSyncAt: '2026-02-30T10:00:00',
					lastError: { code: 'NOT_A_CODE' as AppErrorCode, traceId: 'bad trace\nid' },
				},
			}),
		);
		assert.ok(report.includes('Last sync: never\n'));
		assert.ok(report.includes('Last error: UNKNOWN - Code Time Tracker could not complete the request.\n'));
		assert.ok(!report.includes('bad trace'));
		assert.ok(!report.includes('NOT_A_CODE'));

		for (const invalid of [
			'2026-12-19T09:08',
			'2026-12-19T09:08:07.123',
			'2026-12-19 09:08:07',
			'2026-12-19T09:08:07Z',
			'2026-13-01T00:00:00',
			'2026-12-19T24:00:00',
		]) {
			const variant = buildDiagnosticsReport(
				baseInput({ sync: { ...baseInput().sync, lastSyncAt: invalid } }),
			);
			assert.ok(variant.includes('Last sync: never\n'), invalid);
		}

		const leap = buildDiagnosticsReport(
			baseInput({ sync: { ...baseInput().sync, lastSyncAt: '2024-02-29T23:59:59' } }),
		);
		assert.ok(leap.includes('Last sync: 2024-02-29T23:59:59\n'));

		const longTrace = buildDiagnosticsReport(
			baseInput({
				sync: {
					...baseInput().sync,
					lastError: { code: 'SYNC_SERVER', traceId: 'a'.repeat(65) },
				},
			}),
		);
		assert.ok(longTrace.includes('Last error: SYNC_SERVER - The sync server returned an error. Try again later.\n'));
	});

	test('should sanitize versions, os description and control characters', () => {
		const report = buildDiagnosticsReport(
			baseInput({
				extensionVersion: ' 1.2.3\u0000\n ',
				vscodeVersion: `v${'1'.repeat(80)}\u0007`,
				osDescription: `linux\n${'o'.repeat(100)}`,
			}),
		);
		const lines = report.split('\n');
		assert.strictEqual(lines[2], 'Extension: 1.2.3');
		assert.strictEqual(lines[3], `VS Code: v${'1'.repeat(63)}`);
		assert.strictEqual(lines[4], `OS: linux${'o'.repeat(75)}`);
		assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f]/.test(lines.slice(2, 5).join('\n')));
	});

	test('should strip control characters from log lines and cap message length', () => {
		const longMessage = 'm'.repeat(700);
		const report = buildDiagnosticsReport(
			baseInput({
				logRecords: [
					logRecord(0, 'line1\r\nline2\u0007', { at: '2026-12-19T10:00:00.000Z\nINJECT' }),
					logRecord(1, longMessage, { level: 'debug' }),
				],
			}),
		);
		const lines = report.split('\n');
		const first = lines.find((line) => line.includes('line1line2'));
		assert.strictEqual(first, '[info] entry-000 line1line2');
		const second = lines.find((line) => line.startsWith('[debug] 2026-12-19T10:00:00.000Z entry-001 '));
		assert.ok(second);
		const messageStart = second.indexOf('entry-001 ') + 'entry-001 '.length;
		assert.strictEqual(second.slice(messageStart), 'm'.repeat(490));
		assert.strictEqual(second.slice(second.indexOf('entry-001 ')).length, 500);
		assert.ok(!lines.some((line) => line.startsWith('INJECT')));
	});

	test('should omit log timestamps that are not ISO-like', () => {
		const report = buildDiagnosticsReport(
			baseInput({
				logRecords: [
					logRecord(0, 'no at', { at: '' }),
					logRecord(1, 'junk at', { at: 'yesterday' }),
					logRecord(2, 'valid at', { at: '2026-12-19T09:08:07.123Z' }),
					logRecord(3, 'offset at', { at: '2026-12-19T09:08:07+02:00' }),
				],
			}),
		);
		assert.ok(report.includes('[info] entry-000 no at\n'));
		assert.ok(report.includes('[info] entry-001 junk at\n'));
		assert.ok(report.includes('[info] 2026-12-19T09:08:07.123Z entry-002 valid at\n'));
		assert.ok(report.endsWith('[info] 2026-12-19T09:08:07+02:00 entry-003 offset at'));
	});

	test('should keep only the last 100 log lines and mark truncation', () => {
		const records: LogRecord[] = [];
		for (let index = 0; index < MAX_DIAGNOSTIC_LOG_LINES + 30; index += 1) {
			records.push(logRecord(index, 'payload'));
		}
		const report = buildDiagnosticsReport(baseInput({ logRecords: records }));
		assert.ok(report.includes('Recent logs (100 of 130):'));
		assert.ok(report.endsWith('... (logs truncated)'));
		assert.ok(!report.includes('entry-000'));
		assert.ok(!report.includes('entry-029'));
		assert.ok(report.includes('entry-030'));
		assert.ok(report.includes('entry-129'));
	});

	test('should enforce the total character cap after redaction and keep headers', () => {
		const records: LogRecord[] = [];
		for (let index = 0; index < MAX_DIAGNOSTIC_LOG_LINES; index += 1) {
			records.push(logRecord(index, 'z'.repeat(500)));
		}
		const report = buildDiagnosticsReport(baseInput({ logRecords: records }));
		assert.ok(report.length <= MAX_DIAGNOSTICS_CHARS, String(report.length));
		assert.ok(report.includes('Code Time Tracker Diagnostics'));
		assert.ok(report.includes('\nSync\n'));
		assert.ok(report.endsWith('... (logs truncated)'));
		const match = /Recent logs \((\d+) of 100\):/.exec(report);
		assert.ok(match);
		const kept = Number(match[1]);
		assert.ok(kept > 0 && kept < MAX_DIAGNOSTIC_LOG_LINES);
		assert.ok(report.includes(`entry-${String(MAX_DIAGNOSTIC_LOG_LINES - 1).padStart(3, '0')} `));
	});

	test('should exclude API keys, auth headers, email, home paths, URLs, labeled IDs and UUIDs from log records', () => {
		const syntheticKey = ['cttak', 'abcdef12', 'diagfixture'].join('_');
		const email = ['dev', 'example.com'].join('@');
		const homePath = ['', 'Users', 'alice', 'secret-project', 'main.ts'].join('/');
		const homePrefix = ['', 'Users', 'alice'].join('/');
		const serverUrl = 'https://example.test/ctt-server/secret-path?token=abc123';
		const authHeader = ['Authorization:', 'Bearer', 'synthetic-auth-value'].join(' ');
		const report = buildDiagnosticsReport(
			baseInput({
				osDescription: 'linux https://example.test/os?x=1',
				logRecords: [
					{ level: 'info', at: '2026-12-19T10:00:00.000Z', message: `key ${syntheticKey}` },
					{
						level: 'info',
						at: '2026-12-19T10:00:00.000Z',
						message: authHeader,
					},
					{ level: 'info', at: '2026-12-19T10:00:00.000Z', message: `contact ${email}` },
					{ level: 'info', at: '2026-12-19T10:00:00.000Z', message: `file ${homePath}` },
					{ level: 'info', at: '2026-12-19T10:00:00.000Z', message: `server ${serverUrl}` },
					{ level: 'info', at: '2026-12-19T10:00:00.000Z', message: 'deviceId=dev-sentinel-9' },
					{ level: 'info', at: '2026-12-19T10:00:00.000Z', message: `session ${SYNTHETIC_UUID}` },
				],
			}),
		);
		assert.ok(!report.includes(syntheticKey));
		assert.ok(!report.includes(email));
		assert.ok(!report.includes(homePrefix));
		assert.ok(!report.includes(serverUrl));
		assert.ok(!report.includes('secret-path'));
		assert.ok(!report.includes('token=abc123'));
		assert.ok(!report.includes('example.test'));
		assert.ok(!report.includes('dev-sentinel-9'));
		assert.ok(!report.includes(SYNTHETIC_UUID));
		assert.ok(report.includes('OS: linux https://***'));
		assert.ok(report.includes('deviceId=***'));
		assert.ok(report.includes('cttak_***'));
	});

	test('should preserve a UUID-shaped traceId in the last error through the final redaction pass', () => {
		const report = buildDiagnosticsReport(
			baseInput({
				sync: {
					...baseInput().sync,
					lastError: { code: 'SYNC_SERVER', traceId: SYNTHETIC_UUID },
				},
			}),
		);
		assert.ok(
			report.includes(
				`Last error: SYNC_SERVER traceId=${SYNTHETIC_UUID} - The sync server returned an error. Try again later.\n`,
			),
		);
	});

	test('should redact a log message before truncating it to 500 characters', () => {
		const prefix = `${'x'.repeat(489)} `;
		const authHeader = ['Bearer', 'tokensecretvalue'].join(' ');
		const report = buildDiagnosticsReport(
			baseInput({
				logRecords: [
					{
						level: 'info',
						at: '2026-12-19T10:00:00.000Z',
						message: `${prefix}${authHeader} trailing`,
					},
				],
			}),
		);
		assert.ok(report.includes(`${prefix}Bearer ***`));
		assert.ok(!report.includes('tokensecretvalue'));
		assert.ok(!report.includes('Bearer tok'));
	});

	test('should handle malformed storage enums safely', () => {
		const report = buildDiagnosticsReport(
			baseInput({
				storage: { status: 'bogus' as DiagnosticsInput['storage']['status'] },
				sync: {
					...baseInput().sync,
					deviceState: 'bogus' as DiagnosticsInput['sync']['deviceState'],
					pendingBinding: 'bogus' as DiagnosticsInput['sync']['pendingBinding'],
				},
			}),
		);
		assert.ok(report.includes('Storage: failed\n'));
		assert.ok(report.includes('Device: not-registered\n'));
		assert.ok(report.includes('Pending binding journal: none\n'));
	});
});
