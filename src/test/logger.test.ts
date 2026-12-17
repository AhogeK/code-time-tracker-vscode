import * as assert from 'assert';
import { AppError } from '../common/errors';
import { createLogger, describeError } from '../common/logger';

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
