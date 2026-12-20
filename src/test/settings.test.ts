import * as assert from 'assert';
import {
	API_KEYS_PAGE_URL,
	DEFAULT_SERVER_URL,
	DEFAULT_SETTINGS,
	resolveSettings,
	type SettingReader,
} from '../common/settings';

function reader(values: Record<string, unknown>): SettingReader {
	return (key) => values[key];
}

suite('Settings resolver', () => {
	test('should default to the public ctt-server and API keys page URLs', () => {
		assert.strictEqual(DEFAULT_SERVER_URL, 'https://ctt.ahogek.com/ctt-server');
		assert.strictEqual(API_KEYS_PAGE_URL, 'https://ctt.ahogek.com/settings/api-keys');
		assert.strictEqual(DEFAULT_SETTINGS.serverUrl, DEFAULT_SERVER_URL);
	});

	test('should return defaults when nothing is configured', () => {
		assert.deepStrictEqual(resolveSettings(reader({})), DEFAULT_SETTINGS);
	});

	test('should keep an explicit empty server URL as configured', () => {
		assert.strictEqual(resolveSettings(reader({ 'sync.serverUrl': '' })).serverUrl, '');
	});

	test('should clamp numeric settings into supported bounds', () => {
		const low = resolveSettings(reader({ 'tracking.idleThresholdSeconds': 1, 'sync.intervalMinutes': -5 }));
		assert.strictEqual(low.idleThresholdSeconds, 10);
		assert.strictEqual(low.syncIntervalMinutes, 0);

		const high = resolveSettings(reader({ 'tracking.idleThresholdSeconds': 99_999, 'sync.intervalMinutes': 99_999 }));
		assert.strictEqual(high.idleThresholdSeconds, 3600);
		assert.strictEqual(high.syncIntervalMinutes, 1440);
	});

	test('should fall back to defaults for malformed values', () => {
		const resolved = resolveSettings(
			reader({
				'tracking.idleThresholdSeconds': Number.NaN,
				'sync.enabled': 'yes',
				'sync.serverUrl': 123,
				'statusBar.period': 'yesterday',
				'statusBar.currentProjectOnly': 1,
			}),
		);
		assert.deepStrictEqual(resolved, DEFAULT_SETTINGS);
	});

	test('should trim configured values and accept valid enum values', () => {
		const resolved = resolveSettings(
			reader({
				'sync.serverUrl': '  https://example.test/ctt-server  ',
				'sync.enabled': true,
				'statusBar.period': 'thisMonth',
				'statusBar.currentProjectOnly': true,
				'sync.intervalMinutes': 15,
			}),
		);
		assert.strictEqual(resolved.serverUrl, 'https://example.test/ctt-server');
		assert.strictEqual(resolved.syncEnabled, true);
		assert.strictEqual(resolved.statusBarPeriod, 'thisMonth');
		assert.strictEqual(resolved.statusBarCurrentProjectOnly, true);
		assert.strictEqual(resolved.syncIntervalMinutes, 15);
	});
});
