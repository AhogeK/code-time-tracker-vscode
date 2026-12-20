import * as assert from 'assert';
import { DEFAULT_SERVER_URL, DEFAULT_SETTINGS, type ExtensionSettings } from '../common/settings';
import {
	MAX_API_KEY_INPUT_LENGTH,
	MAX_RESULT_MESSAGE_LENGTH,
	boundResultMessage,
	parseSettingsExtensionMessage,
	parseSettingsWebviewMessage,
} from '../webview/settings-protocol';

function settings(patch: Partial<ExtensionSettings> = {}): ExtensionSettings {
	return { ...DEFAULT_SETTINGS, ...patch };
}

function validState(patch: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		type: 'state',
		settings: settings(),
		sync: {
			bound: true,
			keyPrefix: 'cttak_Ab-_cd',
			deviceState: 'registered',
			lastSyncAt: '2026-12-19T09:08:07',
			lastErrorCode: 'SYNC_NETWORK',
		},
		pendingCount: 3,
		limits: {
			idleThresholdSeconds: { min: 10, max: 3600 },
			syncIntervalMinutes: { min: 0, max: 1440 },
			serverUrlDefault: DEFAULT_SERVER_URL,
			apiKeysPageUrl: 'https://ctt.ahogek.com/settings/api-keys',
		},
		formRevision: 2,
		...patch,
	};
}

suite('Settings protocol parsing', () => {
	test('should parse every keyless webview message and reject extra keys', () => {
		for (const type of [
			'ready',
			'refresh',
			'unbindApiKey',
			'syncNow',
			'openApiKeysPage',
			'openNativeSettings',
		] as const) {
			assert.deepStrictEqual(parseSettingsWebviewMessage({ type }), { type });
			assert.strictEqual(parseSettingsWebviewMessage({ type, extra: true }), null);
		}
	});

	test('should parse saveSettings strictly with integer bounds', () => {
		const parsed = parseSettingsWebviewMessage({
			type: 'saveSettings',
			settings: settings({ serverUrl: '  https://ctt.example.test/ctt-server  ', syncIntervalMinutes: 0 }),
		});
		assert.deepStrictEqual(parsed, {
			type: 'saveSettings',
			settings: settings({ serverUrl: 'https://ctt.example.test/ctt-server', syncIntervalMinutes: 0 }),
		});

		const badMessages: unknown[] = [
			null,
			[],
			{ type: 'saveSettings' },
			{ type: 'saveSettings', settings: settings(), extra: true },
			{ type: 'saveSettings', settings: { ...settings(), extra: true } },
			{ type: 'saveSettings', settings: { ...settings(), serverUrl: 7 } },
			{ type: 'saveSettings', settings: settings({ serverUrl: 'https://ctt.example.test\n/ctt-server' }) },
			{ type: 'saveSettings', settings: settings({ serverUrl: 'https://ctt.example.test/\u0001ctt-server' }) },
			{ type: 'saveSettings', settings: settings({ serverUrl: `https://ctt.example.test/${'a'.repeat(2048)}` }) },
			{
				type: 'saveSettings',
				settings: settings({ serverUrl: `${' '.repeat(2049)}https://ctt.example.test` }),
			},
			{ type: 'saveSettings', settings: { ...settings(), syncEnabled: 'yes' } },
			{ type: 'saveSettings', settings: settings({ syncIntervalMinutes: 1.5 }) },
			{ type: 'saveSettings', settings: settings({ syncIntervalMinutes: 1441 }) },
			{ type: 'saveSettings', settings: settings({ idleThresholdSeconds: 9 }) },
			{ type: 'saveSettings', settings: settings({ idleThresholdSeconds: 3601 }) },
			{ type: 'saveSettings', settings: settings({ statusBarPeriod: 'yesterday' as never }) },
		];
		for (const message of badMessages) {
			assert.strictEqual(parseSettingsWebviewMessage(message), null);
		}
	});

	test('should validate testConnection urls and bindApiKey secrets', () => {
		assert.deepStrictEqual(
			parseSettingsWebviewMessage({ type: 'testConnection', serverUrl: '  https://ctt.example.test  ' }),
			{ type: 'testConnection', serverUrl: 'https://ctt.example.test' },
		);
		for (const serverUrl of [
			'',
			'   ',
			`https://ctt.example.test/${'a'.repeat(2048)}`,
			`${' '.repeat(2049)}https://ctt.example.test`,
			'http://x\n',
			'https://ctt.example.test/\u0001ctt-server',
		]) {
			assert.strictEqual(parseSettingsWebviewMessage({ type: 'testConnection', serverUrl }), null);
		}
		const longKey = 'k'.repeat(MAX_API_KEY_INPUT_LENGTH);
		assert.deepStrictEqual(
			parseSettingsWebviewMessage({ type: 'bindApiKey', apiKey: `  ${longKey}  ` }),
			{ type: 'bindApiKey', apiKey: longKey },
		);
		for (const apiKey of ['', '  ', `${longKey}k`, 'key\u0000', 42]) {
			assert.strictEqual(parseSettingsWebviewMessage({ type: 'bindApiKey', apiKey }), null);
		}
	});

	test('should parse state server URLs without the webview input text limits', () => {
		for (const serverUrl of [
			`https://ctt.example.test/${'a'.repeat(3000)}`,
			'https://ctt.example.test/ctt-\u0001-server',
		]) {
			const parsed = parseSettingsExtensionMessage(
				validState({ settings: { ...settings(), serverUrl } }),
			);
			assert.ok(parsed !== null && parsed.type === 'state');
			if (parsed !== null && parsed.type === 'state') {
				assert.strictEqual(parsed.settings.serverUrl, serverUrl);
			}
		}
	});

	test('should parse a full state message and reject malformed fields', () => {
		const parsed = parseSettingsExtensionMessage(validState());
		assert.ok(parsed !== null && parsed.type === 'state');
		if (parsed !== null && parsed.type === 'state') {
			assert.strictEqual(parsed.sync.keyPrefix, 'cttak_Ab-_cd');
			assert.strictEqual(parsed.pendingCount, 3);
			assert.strictEqual(parsed.formRevision, 2);
		}
		const unbound = validState({
			sync: { bound: false, deviceState: null },
			pendingCount: null,
		});
		assert.ok(parseSettingsExtensionMessage(unbound)?.type === 'state');

		const badStates: unknown[] = [
			validState({ extra: true }),
			validState({ formRevision: -1 }),
			validState({ formRevision: 1.5 }),
			validState({ pendingCount: -1 }),
			validState({ pendingCount: 1.5 }),
			validState({ settings: { ...settings(), syncIntervalMinutes: 1441 } }),
			validState({ settings: { ...settings(), idleThresholdSeconds: 9 } }),
			validState({ sync: { bound: true, deviceState: null } }),
			validState({ sync: { bound: false, deviceState: 'registered' } }),
			validState({ sync: { bound: true, deviceState: 'not-registered' } }),
			validState({ sync: { bound: true, deviceState: 'registered', keyPrefix: 'x'.repeat(33) } }),
			validState({ sync: { bound: true, deviceState: 'registered', keyPrefix: 'bad\u0001' } }),
			validState({ sync: { bound: true, deviceState: 'registered', lastSyncAt: '2026-02-30T00:00:00' } }),
			validState({ sync: { bound: true, deviceState: 'registered', lastErrorCode: 'NOT_A_CODE' } }),
			validState({
				sync: { bound: true, deviceState: 'registered', extra: true },
			}),
			validState({
				limits: {
					idleThresholdSeconds: { min: 10, max: 3600 },
					syncIntervalMinutes: { min: 0, max: 1440 },
					serverUrlDefault: '',
					apiKeysPageUrl: 'https://ctt.ahogek.com/settings/api-keys',
				},
			}),
			validState({
				limits: {
					idleThresholdSeconds: { min: 10, max: 3600 },
					syncIntervalMinutes: { min: 0, max: 1440 },
					serverUrlDefault: DEFAULT_SERVER_URL,
					apiKeysPageUrl: 'https://ctt.ahogek.com/settings/api-keys',
					extra: true,
				},
			}),
		];
		for (const state of badStates) {
			assert.strictEqual(parseSettingsExtensionMessage(state), null);
		}
	});

	test('should validate result and busy messages fail-closed', () => {
		assert.deepStrictEqual(
			parseSettingsExtensionMessage({
				type: 'result',
				action: 'bind',
				ok: true,
				message: 'API key bound successfully.',
			}),
			{ type: 'result', action: 'bind', ok: true, message: 'API key bound successfully.' },
		);
		assert.deepStrictEqual(
			parseSettingsExtensionMessage({ type: 'busy', action: 'syncNow', active: false }),
			{ type: 'busy', action: 'syncNow', active: false },
		);
		const badMessages: unknown[] = [
			{ type: 'result', action: 'open', ok: true, message: 'x' },
			{ type: 'result', action: 'save', ok: 'yes', message: 'x' },
			{ type: 'result', action: 'save', ok: true, message: '' },
			{ type: 'result', action: 'save', ok: true, message: 'a'.repeat(MAX_RESULT_MESSAGE_LENGTH + 1) },
			{ type: 'result', action: 'save', ok: true, message: 'bad\u0007' },
			{ type: 'result', action: 'save', ok: true, message: 'ok', extra: true },
			{ type: 'busy', action: 'open', active: true },
			{ type: 'busy', action: 'save', active: 1 },
			{ type: 'busy', action: 'save', active: true, extra: true },
			{ type: 'unknown' },
		];
		for (const message of badMessages) {
			assert.strictEqual(parseSettingsExtensionMessage(message), null);
		}
	});

	test('should bound and sanitize result messages', () => {
		assert.strictEqual(boundResultMessage('bad\u0000text\n'), 'bad text');
		assert.strictEqual(boundResultMessage('   '), 'The request could not be completed.');
		assert.strictEqual(
			boundResultMessage('x'.repeat(MAX_RESULT_MESSAGE_LENGTH + 40)).length,
			MAX_RESULT_MESSAGE_LENGTH,
		);
	});
});
