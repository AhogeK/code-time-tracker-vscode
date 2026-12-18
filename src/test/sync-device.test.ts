import * as assert from 'assert';
import { AppError } from '../common/errors';
import { buildDeviceMetadata, withDeviceRecovery } from '../sync/device';
import { SyncHttpError } from '../sync/http';

const DEVICE = '11111111-1111-4111-8111-111111111111';

suite('Sync device metadata and recovery', () => {
	test('should bound metadata values and map platforms using injected identity', () => {
		const longName = `  ${'h'.repeat(300)}  `;
		const metadata = buildDeviceMetadata({
			deviceId: DEVICE,
			hostname: longName,
			platform: 'win32',
			ideVersion: ` ${'v'.repeat(60)} `,
			appVersion: ` ${'a'.repeat(60)} `,
		});
		assert.strictEqual(metadata.deviceId, DEVICE);
		assert.strictEqual(metadata.deviceName.length, 255);
		assert.strictEqual(metadata.platform, 'Windows');
		assert.strictEqual(metadata.ideName, 'VSCode');
		assert.strictEqual(metadata.ideVersion.length, 50);
		assert.strictEqual(metadata.appVersion.length, 50);

		const fallback = buildDeviceMetadata({
			deviceId: DEVICE,
			hostname: '   ',
			platform: 'darwin',
			ideVersion: '',
			appVersion: '',
		});
		assert.strictEqual(fallback.deviceName, 'Unknown device');
		assert.strictEqual(fallback.platform, 'macOS');
		assert.strictEqual(fallback.ideVersion, 'Unknown');
		assert.strictEqual(fallback.appVersion, 'Unknown');
	});

	test('should reject malformed installation ids without leaking hostname', () => {
		assert.throws(
			() => buildDeviceMetadata({
				deviceId: 'bad-device',
				hostname: 'private-host-name',
				platform: 'linux',
				ideVersion: '1',
				appVersion: '1',
			}),
			(error: unknown) => error instanceof AppError &&
				error.code === 'CONFIG_INVALID' &&
				!error.message.includes('private-host-name'),
		);
	});

	test('should re-register once on 404 COMMON_002 and retry only once', async () => {
		let attempts = 0;
		let registrations = 0;
		const result = await withDeviceRecovery(
			async () => {
				attempts += 1;
				if (attempts === 1) {
					throw new SyncHttpError({ code: 'SYNC_SERVER', httpStatus: 404, serverCode: 'COMMON_002' });
				}
				return 'ok';
			},
			async () => {
				registrations += 1;
			},
		);
		assert.strictEqual(result, 'ok');
		assert.strictEqual(attempts, 2);
		assert.strictEqual(registrations, 1);

		let secondAttempts = 0;
		let secondRegistrations = 0;
		await assert.rejects(
			() => withDeviceRecovery(
				async () => {
					secondAttempts += 1;
					throw new SyncHttpError({ code: 'SYNC_SERVER', httpStatus: 404, serverCode: 'COMMON_002' });
				},
				async () => {
					secondRegistrations += 1;
				},
			),
			(error: unknown) => error instanceof SyncHttpError && error.code === 'SYNC_DEVICE_REVOKED',
		);
		assert.strictEqual(secondAttempts, 2);
		assert.strictEqual(secondRegistrations, 1);
	});

	test('should not register or retry for non-device 404 and terminal auth failures', async () => {
		for (const error of [
			new SyncHttpError({ code: 'SYNC_SERVER', httpStatus: 404, serverCode: 'UNKNOWN' }),
			new SyncHttpError({ code: 'SYNC_AUTH_FAILED', httpStatus: 401, serverCode: 'AUTH_010' }),
		]) {
			let registrations = 0;
			let attempts = 0;
			await assert.rejects(
				() => withDeviceRecovery(
					async () => {
						attempts += 1;
						throw error;
					},
					async () => {
						registrations += 1;
					},
				),
				(thrown: unknown) => thrown === error,
			);
			assert.strictEqual(attempts, 1);
			assert.strictEqual(registrations, 0);
		}
	});
});
