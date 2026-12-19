import * as assert from 'assert';
import { DEFAULT_SETTINGS, type ExtensionSettings } from '../common/settings';
import {
	INVALID_IDLE_THRESHOLD_MESSAGE,
	INVALID_SERVER_URL_MESSAGE,
	INVALID_SETTINGS_MESSAGE,
	INVALID_STATUS_BAR_PERIOD_MESSAGE,
	INVALID_SYNC_INTERVAL_MESSAGE,
	SettingsActionUnavailableError,
	validateSettingsDraft,
} from '../ui/settings-actions';

function draft(patch: Partial<ExtensionSettings> = {}): ExtensionSettings {
	return { ...DEFAULT_SETTINGS, ...patch };
}

suite('Settings draft validation', () => {
	test('should canonicalize a valid server URL and keep the remaining values', () => {
		const result = validateSettingsDraft(
			draft({
				serverUrl: '  https://ctt.example.test/ctt-server/  ',
				syncEnabled: true,
				syncIntervalMinutes: 15,
				idleThresholdSeconds: 120,
				statusBarPeriod: 'thisWeek',
				statusBarCurrentProjectOnly: true,
			}),
		);
		assert.deepStrictEqual(result, {
			ok: true,
			value: {
				serverUrl: 'https://ctt.example.test/ctt-server',
				syncEnabled: true,
				syncIntervalMinutes: 15,
				idleThresholdSeconds: 120,
				statusBarPeriod: 'thisWeek',
				statusBarCurrentProjectOnly: true,
			},
		});
	});

	test('should accept loopback http and the inclusive integer bounds', () => {
		assert.deepStrictEqual(
			validateSettingsDraft(
				draft({
					serverUrl: 'http://127.0.0.1:8080/ctt-server/',
					syncIntervalMinutes: 0,
					idleThresholdSeconds: 10,
				}),
			),
			{
				ok: true,
				value: {
					...draft(),
					serverUrl: 'http://127.0.0.1:8080/ctt-server',
					syncIntervalMinutes: 0,
					idleThresholdSeconds: 10,
				},
			},
		);
		assert.strictEqual(
			validateSettingsDraft(draft({ syncIntervalMinutes: 1440, idleThresholdSeconds: 3600 })).ok,
			true,
		);
	});

	test('should reject invalid server URLs with the fixed message', () => {
		for (const serverUrl of [
			'',
			'   ',
			'not-a-url',
			'ftp://ctt.example.test/ctt-server',
			'http://ctt.example.test/ctt-server',
			['https://user:pw', 'ctt.example.test/ctt-server'].join('@'),
			'https://ctt.example.test/ctt-server?token=x',
		]) {
			assert.deepStrictEqual(validateSettingsDraft(draft({ serverUrl })), {
				ok: false,
				message: INVALID_SERVER_URL_MESSAGE,
			});
		}
	});

	test('should reject non-integer or out-of-range intervals and idle thresholds', () => {
		for (const syncIntervalMinutes of [-1, 1441, 1.5, Number.NaN]) {
			assert.deepStrictEqual(validateSettingsDraft(draft({ syncIntervalMinutes })), {
				ok: false,
				message: INVALID_SYNC_INTERVAL_MESSAGE,
			});
		}
		for (const idleThresholdSeconds of [9, 3601, 10.5, Number.NaN]) {
			assert.deepStrictEqual(validateSettingsDraft(draft({ idleThresholdSeconds })), {
				ok: false,
				message: INVALID_IDLE_THRESHOLD_MESSAGE,
			});
		}
	});

	test('should return the first validation failure without normalizing later fields', () => {
		assert.deepStrictEqual(
			validateSettingsDraft(
				draft({ serverUrl: 'bad', syncIntervalMinutes: 99_999, idleThresholdSeconds: 1 }),
			),
			{ ok: false, message: INVALID_SERVER_URL_MESSAGE },
		);
		assert.deepStrictEqual(
			validateSettingsDraft(
				draft({ serverUrl: 'https://ctt.example.test/ctt-server', syncIntervalMinutes: 99_999, idleThresholdSeconds: 1 }),
			),
			{ ok: false, message: INVALID_SYNC_INTERVAL_MESSAGE },
		);
	});

	test('should reject an unknown period and malformed booleans', () => {
		assert.deepStrictEqual(
			validateSettingsDraft(draft({ statusBarPeriod: 'yesterday' as never })),
			{ ok: false, message: INVALID_STATUS_BAR_PERIOD_MESSAGE },
		);
		assert.deepStrictEqual(
			validateSettingsDraft(draft({ syncEnabled: 'yes' as never })),
			{ ok: false, message: INVALID_SETTINGS_MESSAGE },
		);
		assert.strictEqual(new SettingsActionUnavailableError('unavailable').message, 'unavailable');
	});
});
