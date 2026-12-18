import * as assert from 'assert';
import { APP_ERROR_CODES, AppError, type AppErrorCode } from '../common/errors';
import { projectPublicFailure, publicMessageForCode } from '../ui/public-errors';

suite('Public error projection', () => {
	test('should map known app error codes to fixed text without raw message or hint', () => {
		const failure = projectPublicFailure(
			new AppError({
				code: 'DATABASE_NOT_FOUND',
				message: 'missing /tmp/private/coding_data.db?token=leaked-token',
				hint: 'see http://192.0.2.10/admin',
			}),
		);
		assert.strictEqual(failure.code, 'DATABASE_NOT_FOUND');
		assert.strictEqual(
			failure.message,
			'The shared Code Time Tracker database was not found. Open the JetBrains plugin once to create it.',
		);
		assert.ok(!failure.message.includes('/tmp/private'));
		assert.ok(!failure.message.includes('leaked-token'));
		assert.ok(!failure.message.includes('http'));
	});

	test('should map unexpected errors and non-errors to the generic UNKNOWN failure', () => {
		const leaked = projectPublicFailure(new Error('secret=/tmp/alice/config token fakesecret'));
		assert.deepStrictEqual(leaked, {
			code: 'UNKNOWN',
			message: 'Code Time Tracker could not complete the request.',
		});
		assert.deepStrictEqual(projectPublicFailure('raw string'), {
			code: 'UNKNOWN',
			message: 'Code Time Tracker could not complete the request.',
		});
		assert.strictEqual(projectPublicFailure(undefined).code, 'UNKNOWN');
	});

	test('should map a rejected sync request to fixed text', () => {
		const failure = projectPublicFailure(
			new AppError({ code: 'SYNC_REQUEST_REJECTED', message: 'raw /tmp/private rejection' }),
		);
		assert.deepStrictEqual(failure, {
			code: 'SYNC_REQUEST_REJECTED',
			message: 'The sync server rejected the sync request. Update the extension if this persists.',
		});
	});

	test('should provide a bounded fixed message for every declared error code', () => {
		for (const code of APP_ERROR_CODES) {
			const failure = projectPublicFailure(new AppError({ code, message: 'internal /tmp/path' }));
			assert.strictEqual(failure.code, code);
			assert.ok(failure.message.length > 0 && failure.message.length <= 160, code);
			assert.ok(!/[\u0000-\u001f\u007f]/.test(failure.message), code);
			assert.ok(!failure.message.includes('/tmp/path'), code);
		}
	});

	test('should derive the public message directly from a code with an UNKNOWN fallback', () => {
		for (const code of APP_ERROR_CODES) {
			const failure = projectPublicFailure(new AppError({ code, message: 'internal' }));
			assert.strictEqual(publicMessageForCode(code), failure.message);
		}
		const unknown = publicMessageForCode('NOT_A_REAL_CODE' as AppErrorCode);
		assert.strictEqual(unknown, 'Code Time Tracker could not complete the request.');
	});
});
