import * as assert from 'assert';
import { AppError, type AppErrorCode } from '../common/errors';
import {
	MAX_LOG_RECORD_CHARS,
	createLogBuffer,
	createLogger,
	describeError,
	errorLogTag,
	type LogBufferOptions,
} from '../common/logger';

class CapturingChannel {
	readonly lines: { level: string; text: string }[] = [];

	trace(message: string): void {
		this.lines.push({ level: 'trace', text: message });
	}
	debug(message: string): void {
		this.lines.push({ level: 'debug', text: message });
	}
	info(message: string): void {
		this.lines.push({ level: 'info', text: message });
	}
	warn(message: string): void {
		this.lines.push({ level: 'warn', text: message });
	}
	error(message: string): void {
		this.lines.push({ level: 'error', text: message });
	}
}

suite('Redacting logger', () => {
	test('should redact credentials in messages and error details while keeping traceId', () => {
		const channel = new CapturingChannel();
		const logger = createLogger(channel);
		const syntheticKey = ['cttak', 'abcdef12', 'loggerfixture'].join('_');
		const email = ['dev', 'example.com'].join('@');
		const error = new AppError({
			code: 'SYNC_AUTH_FAILED',
			message: 'Rejected for ' + ['Bearer', 'secret-token'].join(' '),
			hint: `Paste a new key from ${email}`,
			traceId: '0123456789abcdef0123456789abcdef',
		});
		logger.error(`Sync failed with ${syntheticKey}`, error);

		assert.strictEqual(channel.lines.length, 1);
		const text = channel.lines[0].text;
		assert.ok(!text.includes(syntheticKey));
		assert.ok(!text.includes('secret-token'));
		assert.ok(!text.includes(email));
		assert.ok(text.includes('SYNC_AUTH_FAILED'));
		assert.ok(text.includes('traceId=0123456789abcdef0123456789abcdef'));
	});

	test('should omit trace ids with unsafe characters', () => {
		const error = new AppError({
			code: 'SYNC_SERVER',
			message: 'failed',
			traceId: 'bad trace/id with spaces',
		});
		assert.strictEqual(describeError(error), 'SYNC_SERVER: failed');
	});

	test('should format unknown errors without throwing', () => {
		assert.strictEqual(describeError('plain'), 'plain');
		assert.match(describeError(new Error('boom')), /boom/);
	});
});

suite('Log buffer and error tags', () => {
	test('should capture every level with redacted text and injected timestamps', () => {
		const buffer = createLogBuffer();
		const channel = new CapturingChannel();
		const at = new Date('2026-01-02T03:04:05.000Z');
		const logger = createLogger(channel, { buffer, now: () => at });
		const syntheticKey = ['cttak', 'abcdef12', 'logfixture'].join('_');
		const email = ['dev', 'example.com'].join('@');

		logger.trace(`trace ${syntheticKey}`);
		logger.debug('debug line');
		logger.info('info line https://example.test/ctt-server?token=abc');
		logger.warn('warn line', 'SYNC_SERVER traceId=abc-123');
		logger.error(`error ${email}`);

		const records = buffer.snapshot();
		assert.deepStrictEqual(
			records.map((record) => record.level),
			['trace', 'debug', 'info', 'warn', 'error'],
		);
		for (const record of records) {
			assert.strictEqual(record.at, '2026-01-02T03:04:05.000Z');
		}
		assert.strictEqual(records[0].message, 'trace cttak_***');
		assert.strictEqual(records[1].message, 'debug line');
		assert.strictEqual(records[2].message, 'info line https://***');
		assert.strictEqual(records[3].message, 'warn line | SYNC_SERVER traceId=abc-123');
		assert.strictEqual(records[4].message, 'error d***@example.com');
		const joined = records.map((record) => record.message).join('\n');
		assert.ok(!joined.includes(syntheticKey));
		assert.ok(!joined.includes(email));
		assert.ok(!joined.includes('token=abc'));
	});

	test('should call the injected clock for each buffered line', () => {
		const buffer = createLogBuffer();
		const timestamps = [new Date('2026-01-02T03:04:05.000Z'), new Date('2026-01-02T03:04:06.000Z')];
		let index = 0;
		const logger = createLogger(new CapturingChannel(), {
			buffer,
			now: () => timestamps[index++] ?? timestamps[timestamps.length - 1],
		});
		logger.debug('first');
		logger.info('second');
		assert.deepStrictEqual(
			buffer.snapshot().map((record) => record.at),
			['2026-01-02T03:04:05.000Z', '2026-01-02T03:04:06.000Z'],
		);
	});

	test('should truncate only the buffered copy to the record cap', () => {
		const buffer = createLogBuffer();
		const channel = new CapturingChannel();
		const logger = createLogger(channel, { buffer, now: () => new Date('2026-01-02T03:04:05.000Z') });
		const longMessage = 'x'.repeat(MAX_LOG_RECORD_CHARS + 100);

		logger.info(longMessage);

		assert.strictEqual(channel.lines[0].text, longMessage);
		const record = buffer.snapshot()[0];
		assert.strictEqual(record.message.length, MAX_LOG_RECORD_CHARS);
		assert.strictEqual(record.message, `${'x'.repeat(MAX_LOG_RECORD_CHARS - 3)}...`);
	});

	test('should keep the exact record at the truncation boundary unchanged', () => {
		const buffer = createLogBuffer();
		const logger = createLogger(new CapturingChannel(), { buffer });
		const exact = 'y'.repeat(MAX_LOG_RECORD_CHARS);
		logger.info(exact);
		assert.strictEqual(buffer.snapshot()[0].message, exact);
	});

	function pushRecords(options: LogBufferOptions | undefined, count: number): readonly string[] {
		const buffer = createLogBuffer(options);
		for (let index = 0; index < count; index += 1) {
			buffer.push({ level: 'info', at: '2026-01-02T03:04:05.000Z', message: `m${index}` });
		}
		return buffer.snapshot().map((record) => record.message);
	}

	test('should default capacity to 200 and keep the newest records in order', () => {
		const messages = pushRecords(undefined, 250);
		assert.strictEqual(messages.length, 200);
		assert.strictEqual(messages[0], 'm50');
		assert.strictEqual(messages[199], 'm249');
	});

	test('should clamp capacity to 1..1000 and floor fractional values', () => {
		assert.deepStrictEqual(pushRecords({ capacity: 0 }, 3), ['m2']);
		assert.deepStrictEqual(pushRecords({ capacity: -5 }, 3), ['m2']);
		const floored = pushRecords({ capacity: 2.9 }, 4);
		assert.deepStrictEqual(floored, ['m2', 'm3']);
		const capped = pushRecords({ capacity: 5000 }, 1005);
		assert.strictEqual(capped.length, 1000);
		assert.strictEqual(capped[0], 'm5');
		assert.strictEqual(capped[999], 'm1004');
	});

	test('should fall back to 200 for non-number and non-finite capacities', () => {
		for (const capacity of ['bad', Number.NaN, Number.POSITIVE_INFINITY, undefined] as unknown[]) {
			const messages = pushRecords({ capacity } as LogBufferOptions, 205);
			assert.strictEqual(messages.length, 200, String(capacity));
			assert.strictEqual(messages[0], 'm5');
		}
	});

	test('should isolate snapshots from later pushes and caller mutation and clear cleanly', () => {
		const buffer = createLogBuffer({ capacity: 3 });
		buffer.push({ level: 'debug', at: 'a', message: 'one' });
		buffer.push({ level: 'info', at: 'b', message: 'two' });
		const first = buffer.snapshot() as { level: string; at: string; message: string }[];
		first.push({ level: 'error', at: 'c', message: 'injected' });
		first[0].message = 'mutated';
		assert.deepStrictEqual(buffer.snapshot(), [
			{ level: 'debug', at: 'a', message: 'one' },
			{ level: 'info', at: 'b', message: 'two' },
		]);
		buffer.clear();
		assert.deepStrictEqual(buffer.snapshot(), []);
	});

	test('should build safe error log tags for app errors, error names and unknown values', () => {
		assert.strictEqual(errorLogTag(new AppError({ code: 'SYNC_SERVER', message: 'secret /tmp/path' })), 'SYNC_SERVER');
		assert.strictEqual(
			errorLogTag(
				new AppError({
					code: 'SYNC_AUTH_FAILED',
					message: 'secret message',
					traceId: 'abc-123-XYZ',
				}),
			),
			'SYNC_AUTH_FAILED traceId=abc-123-XYZ',
		);
		assert.strictEqual(
			errorLogTag(new AppError({ code: 'SYNC_SERVER', message: 'x', traceId: 'bad trace/id' })),
			'SYNC_SERVER',
		);
		assert.strictEqual(
			errorLogTag(new AppError({ code: 'SYNC_SERVER', message: 'x', traceId: 'a'.repeat(65) })),
			'SYNC_SERVER',
		);
		assert.strictEqual(
			errorLogTag(new AppError({ code: 'NOT_A_CODE' as AppErrorCode, message: 'x', traceId: 'safe' })),
			'UNKNOWN',
		);
		assert.strictEqual(errorLogTag(new TypeError('secret')), 'TypeError');
		const badName = new Error('secret');
		badName.name = 'bad name!';
		assert.strictEqual(errorLogTag(badName), 'Error');
		const tooLongName = new Error('secret');
		tooLongName.name = `A${'b'.repeat(64)}`;
		assert.strictEqual(errorLogTag(tooLongName), 'Error');
		assert.strictEqual(errorLogTag('plain'), 'unknown error');
		assert.strictEqual(errorLogTag(undefined), 'unknown error');
		assert.strictEqual(errorLogTag(null), 'unknown error');
		assert.strictEqual(errorLogTag(42), 'unknown error');
	});

	test('should tolerate throwing getters in error log tags', () => {
		const throwingName = new Error('x');
		Object.defineProperty(throwingName, 'name', {
			get() {
				throw new Error('getter');
			},
		});
		assert.strictEqual(errorLogTag(throwingName), 'Error');

		const throwingCode = new AppError({ code: 'SYNC_SERVER', message: 'x' });
		Object.defineProperty(throwingCode, 'code', {
			get() {
				throw new Error('getter');
			},
		});
		assert.strictEqual(errorLogTag(throwingCode), 'UNKNOWN');

		const throwingTraceId = new AppError({ code: 'SYNC_SERVER', message: 'x', traceId: 'safe' });
		Object.defineProperty(throwingTraceId, 'traceId', {
			get() {
				throw new Error('getter');
			},
		});
		assert.strictEqual(errorLogTag(throwingTraceId), 'SYNC_SERVER');
	});
});
