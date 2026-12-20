import * as assert from 'assert';
import { AppError } from '../common/errors';
import {
	API_KEYS_PAGE_URL,
	DEFAULT_SETTINGS,
	type ExtensionSettings,
} from '../common/settings';
import { PROBE_NOT_CTT_SERVER_MESSAGE, type ProbePublicConfigResult } from '../sync/api';
import type { SyncStatus } from '../sync/binding';
import type { SyncRunResult } from '../sync/coordinator';
import { publicMessageForCode } from '../ui/public-errors';
import {
	BIND_SUCCESS_MESSAGE,
	INVALID_SERVER_URL_MESSAGE,
	SERVER_REACHABLE_MESSAGE,
	SETTINGS_SAVED_MESSAGE,
	SettingsActionUnavailableError,
	SYNC_BUSY_MESSAGE,
	SYNC_COMPLETED_MESSAGE,
	SYNC_NOW_GATE_MESSAGE,
	UNBIND_SUCCESS_MESSAGE,
} from '../ui/settings-actions';
import { escapeHtml } from '../ui/statistics-html';
import type {
	SettingsPanelControllerOptions,
	SettingsPanelSurface,
} from '../ui/settings-panel';
import { SettingsPanelController } from '../ui/settings-panel';
import type {
	SettingsAction,
	SettingsExtensionMessage,
	SettingsStatePayload,
} from '../webview/settings-protocol';
import { syntheticKey } from './sync-test-helpers';

type ResultMessage = Extract<SettingsExtensionMessage, { readonly type: 'result' }>;
type BusyMessage = Extract<SettingsExtensionMessage, { readonly type: 'busy' }>;

class FakeSurface implements SettingsPanelSurface {
	readonly cspSource = 'https://webview.test';
	readonly scriptUri = 'https://webview.test/dist/webview/settings.js';
	readonly styleUri = 'https://webview.test/dist/webview/settings.css';
	html = '';
	readonly messages: SettingsExtensionMessage[] = [];
	revealed = 0;
	disposed = 0;
	private messageListener: ((raw: unknown) => void) | undefined;
	private disposeListener: (() => void) | undefined;

	setHtml(html: string): void {
		this.html = html;
	}

	postMessage(message: SettingsExtensionMessage): void {
		this.messages.push(message);
	}

	onDidReceiveMessage(listener: (raw: unknown) => void): { dispose(): void } {
		this.messageListener = listener;
		return {
			dispose: () => {
				this.messageListener = undefined;
			},
		};
	}

	onDidDispose(listener: () => void): { dispose(): void } {
		this.disposeListener = listener;
		return {
			dispose: () => {
				this.disposeListener = undefined;
			},
		};
	}

	reveal(): void {
		this.revealed += 1;
	}

	dispose(): void {
		this.disposed += 1;
		this.disposeListener?.();
	}

	emitMessage(raw: unknown): void {
		this.messageListener?.(raw);
	}

	closeByUser(): void {
		this.disposeListener?.();
	}
}

interface Deferred<T> {
	readonly promise: Promise<T>;
	resolve(value: T): void;
	reject(reason?: unknown): void;
}

function deferred<T>(): Deferred<T> {
	let resolveFn: ((value: T) => void) | undefined;
	let rejectFn: ((reason?: unknown) => void) | undefined;
	const promise = new Promise<T>((resolve, reject) => {
		resolveFn = resolve;
		rejectFn = reject;
	});
	return {
		promise,
		resolve: (value) => resolveFn?.(value),
		reject: (reason) => rejectFn?.(reason),
	};
}

async function flush(): Promise<void> {
	for (let index = 0; index < 20; index += 1) {
		await Promise.resolve();
	}
}

function settings(patch: Partial<ExtensionSettings> = {}): ExtensionSettings {
	return { ...DEFAULT_SETTINGS, ...patch };
}

function status(patch: Partial<SyncStatus> = {}): SyncStatus {
	return { bound: false, ...patch };
}

interface Controls {
	settings: ExtensionSettings;
	status: SyncStatus | undefined;
	pending: number | null;
	probeResult: ProbePublicConfigResult;
	confirm: boolean;
	runSyncResult: SyncRunResult;
	saveImpl: (next: ExtensionSettings) => Promise<void>;
	bindImpl: (apiKey: string) => Promise<void>;
	unbindImpl: () => Promise<void>;
	runSyncImpl: () => Promise<SyncRunResult>;
	externalImpl: (url: string) => Promise<void>;
}

interface Calls {
	readonly saves: ExtensionSettings[];
	readonly probes: string[];
	readonly binds: string[];
	readonly unbinds: number;
	readonly runs: number;
	readonly externals: string[];
	readonly nativeSettings: number;
}

function setup(overrides: Partial<SettingsPanelControllerOptions> = {}): {
	controller: SettingsPanelController;
	surfaces: FakeSurface[];
	debug: string[];
	controls: Controls;
	calls: Calls;
} {
	const surfaces: FakeSurface[] = [];
	const debug: string[] = [];
	const saves: ExtensionSettings[] = [];
	const probes: string[] = [];
	const binds: string[] = [];
	const externals: string[] = [];
	const counters = { unbinds: 0, runs: 0, nativeSettings: 0 };
	const controls: Controls = {
		settings: settings(),
		status: undefined,
		pending: 0,
		probeResult: { ok: true },
		confirm: true,
		runSyncResult: { outcome: 'completed' },
		saveImpl: async () => undefined,
		bindImpl: async () => undefined,
		unbindImpl: async () => undefined,
		runSyncImpl: async () => controls.runSyncResult,
		externalImpl: async () => undefined,
	};
	const calls: Calls = {
		saves,
		probes,
		binds,
		get unbinds() {
			return counters.unbinds;
		},
		get runs() {
			return counters.runs;
		},
		externals,
		get nativeSettings() {
			return counters.nativeSettings;
		},
	};
	const options: SettingsPanelControllerOptions = {
		createSurface: () => {
			const surface = new FakeSurface();
			surfaces.push(surface);
			return surface;
		},
		getSettings: () => controls.settings,
		saveSettings: async (next) => {
			saves.push(next);
			await controls.saveImpl(next);
		},
		probeServer: async (server) => {
			probes.push(server.baseUrl);
			return controls.probeResult;
		},
		getSyncStatus: async () => controls.status,
		getPendingCount: async () => controls.pending,
		bindApiKey: async (apiKey) => {
			binds.push(apiKey);
			await controls.bindImpl(apiKey);
		},
		confirmUnbind: async () => controls.confirm,
		unbindApiKey: async () => {
			counters.unbinds += 1;
			await controls.unbindImpl();
		},
		runSyncNow: async () => {
			counters.runs += 1;
			return await controls.runSyncImpl();
		},
		openExternal: async (url) => {
			externals.push(url);
			await controls.externalImpl(url);
		},
		openNativeSettings: async () => {
			counters.nativeSettings += 1;
		},
		onDebug: (message) => debug.push(message),
		nonceFactory: () => 'fixed-nonce_123',
		...overrides,
	};
	return {
		controller: new SettingsPanelController(options),
		surfaces,
		debug,
		controls,
		calls,
	};
}

function stateMessages(surface: FakeSurface): SettingsStatePayload[] {
	const states: SettingsStatePayload[] = [];
	for (const message of surface.messages) {
		if (message.type === 'state') {
			states.push(message);
		}
	}
	return states;
}

function resultMessages(surface: FakeSurface): ResultMessage[] {
	const results: ResultMessage[] = [];
	for (const message of surface.messages) {
		if (message.type === 'result') {
			results.push(message);
		}
	}
	return results;
}

function busyMessages(surface: FakeSurface): BusyMessage[] {
	const busy: BusyMessage[] = [];
	for (const message of surface.messages) {
		if (message.type === 'busy') {
			busy.push(message);
		}
	}
	return busy;
}

function messageTypes(surface: FakeSurface): string[] {
	return surface.messages.map((message) => message.type);
}

async function openReady(harness: ReturnType<typeof setup>): Promise<FakeSurface> {
	harness.controller.open();
	const surface = harness.surfaces[harness.surfaces.length - 1];
	surface.emitMessage({ type: 'ready' });
	await flush();
	return surface;
}

suite('Settings panel controller', () => {
	test('should build the CSP document and push state only after ready', async () => {
		const harness = setup();
		harness.controller.open();
		assert.strictEqual(harness.surfaces.length, 1);
		const surface = harness.surfaces[0];
		assert.ok(surface.html.includes(escapeHtml("default-src 'none'; base-uri 'none'; form-action 'none';")));
		assert.ok(surface.html.includes(escapeHtml("script-src 'nonce-fixed-nonce_123'")));
		assert.ok(surface.html.includes('src="https://webview.test/dist/webview/settings.js"'));
		assert.ok(surface.html.includes('href="https://webview.test/dist/webview/settings.css"'));
		assert.strictEqual(harness.surfaces[0].messages.length, 0);

		surface.emitMessage({ type: 'ready' });
		await flush();
		const states = stateMessages(surface);
		assert.strictEqual(states.length, 1);
		assert.strictEqual(states[0].formRevision, 1);
		assert.deepStrictEqual(states[0].settings, settings());
		assert.strictEqual(states[0].pendingCount, 0);
		assert.strictEqual(states[0].limits.serverUrlDefault, 'https://ctt.ahogek.com/ctt-server');
		assert.strictEqual(states[0].limits.apiKeysPageUrl, 'https://ctt.ahogek.com/settings/api-keys');
		assert.deepStrictEqual(states[0].limits.idleThresholdSeconds, { min: 10, max: 3600 });
		assert.deepStrictEqual(states[0].limits.syncIntervalMinutes, { min: 0, max: 1440 });
		assert.deepStrictEqual(states[0].sync, { bound: false, deviceState: null });

		harness.controller.open();
		assert.strictEqual(harness.surfaces.length, 1);
		assert.strictEqual(surface.revealed, 1);
		await flush();
		assert.strictEqual(stateMessages(surface).length, 2);
		assert.strictEqual(stateMessages(surface)[1].formRevision, 1);
	});

	test('should map bound, revoked and pending sync state without changing the status model', async () => {
		const harness = setup();
		const surface = await openReady(harness);
		harness.controls.status = status({
			bound: true,
			apiKeyPrefix: 'cttak_Ab-_cd',
			lastSyncAt: '2026-12-19T09:08:07',
			lastError: { code: 'SYNC_DEVICE_REVOKED', staticUserMessage: 'revoked' },
		});
		harness.controls.pending = 4;
		harness.controller.refresh();
		await flush();
		const revoked = stateMessages(surface)[stateMessages(surface).length - 1];
		assert.deepStrictEqual(revoked.sync, {
			bound: true,
			keyPrefix: 'cttak_Ab-_cd',
			deviceState: 'revoked',
			lastSyncAt: '2026-12-19T09:08:07',
			lastErrorCode: 'SYNC_DEVICE_REVOKED',
		});
		assert.strictEqual(revoked.pendingCount, 4);

		harness.controls.status = status({
			bound: true,
			lastError: { code: 'SYNC_NETWORK', staticUserMessage: 'network' },
		});
		harness.controls.pending = null;
		harness.controller.refresh();
		await flush();
		const registered = stateMessages(surface)[stateMessages(surface).length - 1];
		assert.deepStrictEqual(registered.sync, {
			bound: true,
			deviceState: 'registered',
			lastErrorCode: 'SYNC_NETWORK',
		});
		assert.strictEqual(registered.pendingCount, null);

		harness.controls.status = undefined;
		harness.controller.refresh();
		await flush();
		const unbound = stateMessages(surface)[stateMessages(surface).length - 1];
		assert.deepStrictEqual(unbound.sync, { bound: false, deviceState: null });
	});

	test('should bump formRevision only on initial ready, Reset refresh and successful save', async () => {
		const harness = setup();
		const surface = await openReady(harness);
		assert.strictEqual(stateMessages(surface).at(-1)?.formRevision, 1);

		harness.controller.refresh();
		await flush();
		assert.strictEqual(stateMessages(surface).at(-1)?.formRevision, 1);

		surface.emitMessage({ type: 'refresh' });
		await flush();
		assert.strictEqual(stateMessages(surface).at(-1)?.formRevision, 2);

		surface.messages.length = 0;
		const draft = settings({
			serverUrl: '  https://ctt.example.test/ctt-server/  ',
			syncEnabled: true,
			syncIntervalMinutes: 15,
			idleThresholdSeconds: 120,
			statusBarPeriod: 'thisMonth',
			statusBarCurrentProjectOnly: true,
		});
		surface.emitMessage({ type: 'saveSettings', settings: draft });
		await flush();
		assert.deepStrictEqual(harness.calls.saves, [
			settings({
				serverUrl: 'https://ctt.example.test/ctt-server',
				syncEnabled: true,
				syncIntervalMinutes: 15,
				idleThresholdSeconds: 120,
				statusBarPeriod: 'thisMonth',
				statusBarCurrentProjectOnly: true,
			}),
		]);
		assert.deepStrictEqual(messageTypes(surface), ['busy', 'result', 'state', 'busy']);
		assert.deepStrictEqual(resultMessages(surface)[0], {
			type: 'result',
			action: 'save',
			ok: true,
			message: SETTINGS_SAVED_MESSAGE,
		});
		assert.strictEqual(stateMessages(surface).at(-1)?.formRevision, 3);
		assert.strictEqual(busyMessages(surface)[0].active, true);
		assert.strictEqual(busyMessages(surface)[1].active, false);

		surface.messages.length = 0;
		surface.emitMessage({
			type: 'saveSettings',
			settings: settings({ serverUrl: 'not-a-url' }),
		});
		await flush();
		assert.strictEqual(harness.calls.saves.length, 1);
		assert.deepStrictEqual(resultMessages(surface)[0], {
			type: 'result',
			action: 'save',
			ok: false,
			message: INVALID_SERVER_URL_MESSAGE,
		});
		assert.strictEqual(stateMessages(surface).at(-1)?.formRevision, 3);

		surface.messages.length = 0;
		surface.emitMessage({
			type: 'saveSettings',
			settings: settings({ syncIntervalMinutes: 1.5 }),
		});
		await flush();
		assert.strictEqual(surface.messages.length, 0);
		assert.strictEqual(harness.calls.saves.length, 1);
	});

	test('should leave formRevision unchanged after bind and unbind so drafts survive', async () => {
		const harness = setup();
		const surface = await openReady(harness);
		assert.strictEqual(stateMessages(surface).at(-1)?.formRevision, 1);

		surface.emitMessage({ type: 'bindApiKey', apiKey: syntheticKey() });
		await flush();
		assert.strictEqual(resultMessages(surface).at(-1)?.ok, true);
		assert.strictEqual(stateMessages(surface).length, 2);
		assert.strictEqual(stateMessages(surface).at(-1)?.formRevision, 1);

		harness.controls.bindImpl = async () => {
			throw new AppError({ code: 'SYNC_AUTH_FAILED', message: 'rejected' });
		};
		surface.emitMessage({ type: 'bindApiKey', apiKey: syntheticKey() });
		await flush();
		assert.strictEqual(resultMessages(surface).at(-1)?.ok, false);
		assert.strictEqual(stateMessages(surface).length, 3);
		assert.strictEqual(stateMessages(surface).at(-1)?.formRevision, 1);

		surface.emitMessage({ type: 'unbindApiKey' });
		await flush();
		assert.strictEqual(resultMessages(surface).at(-1)?.ok, true);
		assert.strictEqual(stateMessages(surface).length, 4);
		assert.strictEqual(stateMessages(surface).at(-1)?.formRevision, 1);

		const resultsBeforeCancel = resultMessages(surface).length;
		const statesBeforeCancel = stateMessages(surface).length;
		harness.controls.confirm = false;
		surface.emitMessage({ type: 'unbindApiKey' });
		await flush();
		assert.strictEqual(resultMessages(surface).length, resultsBeforeCancel);
		assert.strictEqual(stateMessages(surface).length, statesBeforeCancel);
		assert.strictEqual(stateMessages(surface).at(-1)?.formRevision, 1);
	});

	test('should test the edited URL without persisting and map probe results', async () => {
		const harness = setup();
		const surface = await openReady(harness);
		surface.messages.length = 0;

		surface.emitMessage({ type: 'testConnection', serverUrl: '  https://other.example.test/ctt-server/  ' });
		await flush();
		assert.deepStrictEqual(harness.calls.probes, ['https://other.example.test/ctt-server']);
		assert.strictEqual(harness.calls.saves.length, 0);
		assert.deepStrictEqual(resultMessages(surface).at(-1), {
			type: 'result',
			action: 'testConnection',
			ok: true,
			message: SERVER_REACHABLE_MESSAGE,
		});
		assert.deepStrictEqual(messageTypes(surface), ['busy', 'result', 'state', 'busy']);

		const scenarios: Array<[ProbePublicConfigResult, string]> = [
			[{ ok: false, reason: 'proxy' }, publicMessageForCode('SYNC_PROXY_UNSUPPORTED')],
			[{ ok: false, reason: 'network' }, publicMessageForCode('SYNC_NETWORK')],
			[{ ok: false, reason: 'not-ctt-server' }, PROBE_NOT_CTT_SERVER_MESSAGE],
		];
		for (const [probeResult, expected] of scenarios) {
			harness.controls.probeResult = probeResult;
			surface.messages.length = 0;
			surface.emitMessage({ type: 'testConnection', serverUrl: 'https://ctt.example.test/ctt-server' });
			await flush();
			assert.deepStrictEqual(resultMessages(surface).at(-1), {
				type: 'result',
				action: 'testConnection',
				ok: false,
				message: expected,
			});
		}

		const probeCount = harness.calls.probes.length;
		surface.messages.length = 0;
		surface.emitMessage({ type: 'testConnection', serverUrl: 'http://ctt.example.test/ctt-server' });
		await flush();
		assert.strictEqual(harness.calls.probes.length, probeCount);
		assert.deepStrictEqual(resultMessages(surface).at(-1), {
			type: 'result',
			action: 'testConnection',
			ok: false,
			message: INVALID_SERVER_URL_MESSAGE,
		});
		assert.strictEqual(harness.calls.saves.length, 0);
	});

	test('should bind a trimmed key and never leak it into messages or logs', async () => {
		const harness = setup();
		const surface = await openReady(harness);
		const key = syntheticKey();
		surface.messages.length = 0;
		surface.emitMessage({ type: 'bindApiKey', apiKey: `  ${key}  ` });
		await flush();
		assert.deepStrictEqual(harness.calls.binds, [key]);
		assert.deepStrictEqual(resultMessages(surface)[0], {
			type: 'result',
			action: 'bind',
			ok: true,
			message: BIND_SUCCESS_MESSAGE,
		});
		assert.ok(!JSON.stringify(surface.messages).includes(key));
		assert.ok(!harness.debug.join('\n').includes(key));

		harness.controls.bindImpl = async () => {
			throw new AppError({ code: 'SYNC_AUTH_FAILED', message: `raw failure ${key}` });
		};
		surface.messages.length = 0;
		surface.emitMessage({ type: 'bindApiKey', apiKey: key });
		await flush();
		assert.deepStrictEqual(resultMessages(surface).at(-1), {
			type: 'result',
			action: 'bind',
			ok: false,
			message: publicMessageForCode('SYNC_AUTH_FAILED'),
		});
		assert.ok(!JSON.stringify(surface.messages).includes(key));
		assert.ok(!harness.debug.join('\n').includes(key));

		const bindCount = harness.calls.binds.length;
		surface.messages.length = 0;
		surface.emitMessage({ type: 'bindApiKey', apiKey: '   ' });
		surface.emitMessage({ type: 'bindApiKey', apiKey: `${key}\n` });
		await flush();
		assert.strictEqual(harness.calls.binds.length, bindCount);
		assert.strictEqual(resultMessages(surface).length, 0);
		assert.strictEqual(busyMessages(surface).length, 0);
		assert.ok(!harness.debug.join('\n').includes(key));
	});

	test('should confirm unbind and surface unavailable storage', async () => {
		const harness = setup();
		const surface = await openReady(harness);

		surface.messages.length = 0;
		harness.controls.confirm = false;
		surface.emitMessage({ type: 'unbindApiKey' });
		await flush();
		assert.strictEqual(harness.calls.unbinds, 0);
		assert.strictEqual(resultMessages(surface).length, 0);
		assert.deepStrictEqual(
			busyMessages(surface).map((message) => message.active),
			[true, false],
		);

		surface.messages.length = 0;
		harness.controls.confirm = true;
		surface.emitMessage({ type: 'unbindApiKey' });
		await flush();
		assert.strictEqual(harness.calls.unbinds, 1);
		assert.deepStrictEqual(resultMessages(surface)[0], {
			type: 'result',
			action: 'unbind',
			ok: true,
			message: UNBIND_SUCCESS_MESSAGE,
		});

		surface.messages.length = 0;
		harness.controls.unbindImpl = async () => {
			throw new SettingsActionUnavailableError('Code Time Tracker storage is disabled in this test mode.');
		};
		surface.emitMessage({ type: 'unbindApiKey' });
		await flush();
		assert.deepStrictEqual(resultMessages(surface).at(-1), {
			type: 'result',
			action: 'unbind',
			ok: false,
			message: 'Code Time Tracker storage is disabled in this test mode.',
		});
	});

	test('should gate Sync now and map every SyncRunResult', async () => {
		const harness = setup();
		const surface = await openReady(harness);

		surface.messages.length = 0;
		harness.controls.status = status({ bound: false });
		harness.controls.settings = settings({ syncEnabled: true });
		surface.emitMessage({ type: 'syncNow' });
		await flush();
		assert.strictEqual(harness.calls.runs, 0);
		assert.deepStrictEqual(resultMessages(surface).at(-1), {
			type: 'result',
			action: 'syncNow',
			ok: false,
			message: SYNC_NOW_GATE_MESSAGE,
		});

		surface.messages.length = 0;
		harness.controls.status = status({ bound: true });
		harness.controls.settings = settings({ syncEnabled: false });
		surface.emitMessage({ type: 'syncNow' });
		await flush();
		assert.strictEqual(harness.calls.runs, 0);
		assert.strictEqual(resultMessages(surface).at(-1)?.message, SYNC_NOW_GATE_MESSAGE);

		harness.controls.status = status({ bound: true });
		harness.controls.settings = settings({ syncEnabled: true });
		const scenarios: Array<[SyncRunResult, boolean, string]> = [
			[{ outcome: 'completed' }, true, SYNC_COMPLETED_MESSAGE],
			[{ outcome: 'skipped', reason: 'busy' }, false, SYNC_BUSY_MESSAGE],
			[{ outcome: 'skipped', reason: 'disabled' }, false, SYNC_NOW_GATE_MESSAGE],
			[{ outcome: 'skipped', reason: 'unbound' }, false, SYNC_NOW_GATE_MESSAGE],
			[{ outcome: 'skipped', reason: 'disposed' }, false, SYNC_NOW_GATE_MESSAGE],
			[
				{ outcome: 'failed', error: new AppError({ code: 'SYNC_NETWORK', message: 'raw /private/path' }) },
				false,
				publicMessageForCode('SYNC_NETWORK'),
			],
		];
		for (const [result, ok, message] of scenarios) {
			harness.controls.runSyncResult = result;
			surface.messages.length = 0;
			surface.emitMessage({ type: 'syncNow' });
			await flush();
			assert.deepStrictEqual(resultMessages(surface).at(-1), {
				type: 'result',
				action: 'syncNow',
				ok,
				message,
			});
		}
	});

	test('should be single-flight while still serving ready and refresh', async () => {
		const harness = setup();
		const surface = await openReady(harness);
		surface.messages.length = 0;
		const pendingBind = deferred<void>();
		harness.controls.bindImpl = () => pendingBind.promise;

		surface.emitMessage({ type: 'bindApiKey', apiKey: syntheticKey() });
		assert.deepStrictEqual(surface.messages, [{ type: 'busy', action: 'bind', active: true }]);

		surface.emitMessage({
			type: 'saveSettings',
			settings: settings({ serverUrl: 'https://ctt.example.test/ctt-server' }),
		});
		surface.emitMessage({ type: 'unbindApiKey' });
		surface.emitMessage({ type: 'refresh' });
		surface.emitMessage({ type: 'ready' });
		await flush();
		assert.strictEqual(harness.calls.saves.length, 0);
		assert.strictEqual(harness.calls.unbinds, 0);
		assert.strictEqual(resultMessages(surface).length, 0);
		assert.strictEqual(busyMessages(surface).length, 1);
		const statesDuringBind = stateMessages(surface);
		assert.ok(statesDuringBind.length >= 1);
		assert.strictEqual(statesDuringBind.at(-1)?.formRevision, 2);

		pendingBind.resolve();
		await flush();
		assert.deepStrictEqual(
			resultMessages(surface).map((message) => [message.action, message.ok]),
			[['bind', true]],
		);
		assert.deepStrictEqual(busyMessages(surface).at(-1), {
			type: 'busy',
			action: 'bind',
			active: false,
		});
		assert.strictEqual(harness.calls.saves.length, 0);
		assert.strictEqual(harness.calls.unbinds, 0);
	});

	test('should discard a result that settles after dispose and dispose idempotently', async () => {
		const harness = setup();
		const surface = await openReady(harness);
		const pendingBind = deferred<void>();
		harness.controls.bindImpl = () => pendingBind.promise;
		surface.messages.length = 0;
		surface.emitMessage({ type: 'bindApiKey', apiKey: syntheticKey() });
		assert.strictEqual(surface.messages.length, 1);

		harness.controller.dispose();
		assert.strictEqual(surface.disposed, 1);
		pendingBind.resolve();
		await flush();
		assert.strictEqual(surface.messages.length, 1);
		harness.controller.dispose();
		assert.strictEqual(surface.disposed, 1);
		harness.controller.open();
		assert.strictEqual(harness.surfaces.length, 1);
		harness.controller.refresh();
	});

	test('should serve open pages without single-flight and catch external failures', async () => {
		const harness = setup();
		const surface = await openReady(harness);
		surface.messages.length = 0;
		const pendingBind = deferred<void>();
		harness.controls.bindImpl = () => pendingBind.promise;
		surface.emitMessage({ type: 'bindApiKey', apiKey: syntheticKey() });

		surface.emitMessage({ type: 'openApiKeysPage' });
		surface.emitMessage({ type: 'openNativeSettings' });
		await flush();
		assert.deepStrictEqual(harness.calls.externals, [API_KEYS_PAGE_URL]);
		assert.strictEqual(harness.calls.nativeSettings, 1);
		assert.strictEqual(busyMessages(surface).length, 1);

		pendingBind.resolve();
		await flush();

		harness.controls.externalImpl = async () => {
			throw new Error('open failed');
		};
		surface.emitMessage({ type: 'openApiKeysPage' });
		await flush();
		assert.ok(harness.debug.some((message) => message.includes('Could not open the external')));
	});

	test('should ignore malformed messages without echoing their content', async () => {
		const harness = setup();
		const surface = await openReady(harness);
		surface.messages.length = 0;
		const key = syntheticKey();
		surface.emitMessage(null);
		surface.emitMessage({ type: 'ready', extra: true });
		surface.emitMessage({ type: 'unknown' });
		surface.emitMessage({ type: 'bindApiKey', apiKey: `${key}\u0000` });
		await flush();
		assert.strictEqual(surface.messages.length, 0);
		assert.strictEqual(harness.debug.length, 4);
		assert.ok(harness.debug.every((message) => !message.includes(key)));
	});

	test('should recreate a fresh panel after the user closes the previous one', async () => {
		const harness = setup();
		const first = await openReady(harness);
		first.closeByUser();
		harness.controller.refresh();
		harness.controller.open();
		assert.strictEqual(harness.surfaces.length, 2);
		const second = harness.surfaces[1];
		assert.ok(second.html.includes(escapeHtml("script-src 'nonce-fixed-nonce_123'")));
		const firstCount = first.messages.length;
		first.emitMessage({ type: 'ready' });
		second.emitMessage({ type: 'ready' });
		await flush();
		assert.strictEqual(first.messages.length, firstCount);
		assert.strictEqual(stateMessages(second).length, 1);
	});

	test('should drop a state push superseded by a newer reset', async () => {
		const harness = setup();
		const firstStatus = deferred<SyncStatus | undefined>();
		const secondStatus = deferred<SyncStatus | undefined>();
		const queue = [firstStatus, secondStatus];
		const options: SettingsPanelControllerOptions = {
			createSurface: () => {
				const surface = new FakeSurface();
				harness.surfaces.push(surface);
				return surface;
			},
			getSettings: () => harness.controls.settings,
			saveSettings: async () => undefined,
			probeServer: async () => ({ ok: true }),
			getSyncStatus: async () => await (queue.shift()?.promise ?? Promise.resolve(undefined)),
			getPendingCount: async () => 0,
			bindApiKey: async () => undefined,
			confirmUnbind: async () => true,
			unbindApiKey: async () => undefined,
			runSyncNow: async () => ({ outcome: 'completed' }),
			openExternal: async () => undefined,
			openNativeSettings: async () => undefined,
			nonceFactory: () => 'fixed-nonce_123',
		};
		const controller = new SettingsPanelController(options);
		controller.open();
		const surface = harness.surfaces[0];
		surface.emitMessage({ type: 'ready' });
		surface.emitMessage({ type: 'refresh' });
		firstStatus.resolve(status({ bound: true }));
		await flush();
		assert.strictEqual(stateMessages(surface).length, 0);
		secondStatus.resolve(status({ bound: false }));
		await flush();
		const states = stateMessages(surface);
		assert.strictEqual(states.length, 1);
		assert.strictEqual(states[0].formRevision, 2);
		assert.strictEqual(states[0].sync.bound, false);
	});
});
