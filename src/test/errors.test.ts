import * as assert from 'assert';
import { AppError, formatUserError, isAppError, toAppError } from '../common/errors';

suite('Error model', () => {
	test('should preserve AppError instances and their metadata', () => {
		const original = new AppError({
			code: 'SYNC_RATE_LIMITED',
			message: 'Rate limited.',
			hint: 'Try again later.',
			traceId: 'abc123',
			retryAfterMs: 30_000,
		});
		assert.strictEqual(isAppError(original), true);
		assert.strictEqual(toAppError(original), original);
		assert.strictEqual(original.traceId, 'abc123');
		assert.strictEqual(original.retryAfterMs, 30_000);
	});

	test('should wrap unknown thrown values with their cause', () => {
		const cause = new Error('boom');
		const wrapped = toAppError(cause);
		assert.strictEqual(wrapped.code, 'UNKNOWN');
		assert.strictEqual(wrapped.message, 'boom');
		assert.strictEqual(wrapped.cause, cause);

		const fromString = toAppError('plain failure');
		assert.strictEqual(fromString.code, 'UNKNOWN');
		assert.strictEqual(fromString.message, 'plain failure');
	});

	test('should append the hint in user-facing text only when present', () => {
		const withHint = new AppError({ code: 'DATABASE_NOT_FOUND', message: 'Missing.', hint: 'Open the plugin once.' });
		assert.strictEqual(formatUserError(withHint), 'Missing. Open the plugin once.');
		const withoutHint = new AppError({ code: 'DATABASE_NOT_FOUND', message: 'Missing.' });
		assert.strictEqual(formatUserError(withoutHint), 'Missing.');
	});
});
