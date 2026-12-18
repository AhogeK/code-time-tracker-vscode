import * as assert from 'assert';
import { AppError } from '../common/errors';
import type { SyncRunResult } from '../sync/coordinator';
import { createSyncCommandFlows, type SyncCommandFlowsDeps } from '../ui/sync-commands';

interface Harness {
	readonly infos: string[];
	readonly errors: string[];
	readonly warnings: string[];
	readonly logs: string[];
	readonly warnCodes: string[];
	readonly refreshed: number;
}

function makeHarness(overrides: Partial<SyncCommandFlowsDeps> = {}): {
	readonly deps: SyncCommandFlowsDeps;
	readonly harness: Harness;
} {
	const infos: string[] = [];
	const errors: string[] = [];
	const warnings: string[] = [];
	const logs: string[] = [];
	const warnCodes: string[] = [];
	let refreshed = 0;
	const deps: SyncCommandFlowsDeps = {
		getBinding: () => undefined,
		inputApiKey: async () => undefined,
		confirmUnbind: async () => true,
		showInfo: (message) => {
			infos.push(message);
		},
		showError: (message) => {
			errors.push(message);
		},
		refresh: async () => {
			refreshed += 1;
		},
		runSyncNow: async (): Promise<SyncRunResult> => ({ outcome: 'completed' }),
		unavailableMessage: 'Code Time Tracker storage is disabled in this test mode.',
		logger: {
			warn: (message, code) => {
				logs.push(message);
				if (typeof code === 'string') {
					warnCodes.push(code);
				}
			},
		},
		...overrides,
	};
	return {
		deps,
		harness: {
			infos,
			errors,
			warnings,
			logs,
			warnCodes,
			get refreshed() {
				return refreshed;
			},
		},
	};
}

const bindingStub = {
	bindApiKey: async (): Promise<{ serverUserId: string; apiKeyPrefix: string }> => ({
		serverUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
		apiKeyPrefix: 'cttak_Ab-_cd',
	}),
	testConnection: async (): Promise<{ serverUserId: string; apiKeyPrefix: string }> => ({
		serverUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
		apiKeyPrefix: 'cttak_Ab-_cd',
	}),
	unbindApiKey: async (): Promise<void> => undefined,
};

suite('Sync command flows', () => {
	test('should bind a key and show only the display prefix', async () => {
		const { deps, harness } = makeHarness({
			getBinding: () => bindingStub,
			inputApiKey: async () => 'secret-value',
		});
		await createSyncCommandFlows(deps).bindApiKey();
		assert.deepStrictEqual(harness.infos, ['Sync API key bound (cttak_Ab-_cd…).']);
		assert.deepStrictEqual(harness.errors, []);
		assert.strictEqual(harness.refreshed, 1);
		assert.ok(!JSON.stringify(harness).includes('secret-value'));
	});

	test('should cancel silently when the key input is dismissed', async () => {
		const { deps, harness } = makeHarness({
			getBinding: () => bindingStub,
			inputApiKey: async () => undefined,
		});
		await createSyncCommandFlows(deps).bindApiKey();
		assert.deepStrictEqual(harness.infos, []);
		assert.deepStrictEqual(harness.errors, []);
		assert.strictEqual(harness.refreshed, 0);
	});

	test('should report the fixed public failure when binding fails', async () => {
		const { deps, harness } = makeHarness({
			getBinding: () => ({
				...bindingStub,
				bindApiKey: async () => {
					throw new AppError({ code: 'SYNC_AUTH_FAILED', message: 'raw server detail' });
				},
			}),
			inputApiKey: async () => 'secret-value',
		});
		await createSyncCommandFlows(deps).bindApiKey();
		assert.strictEqual(harness.infos.length, 0);
		assert.strictEqual(harness.errors.length, 1);
		assert.ok(!harness.errors[0].includes('raw server detail'));
		assert.deepStrictEqual(harness.logs, ['Bind API key failed.']);
	});

	test('should test the connection and confirm the server identity', async () => {
		const { deps, harness } = makeHarness({ getBinding: () => bindingStub });
		await createSyncCommandFlows(deps).testConnection();
		assert.deepStrictEqual(harness.infos, ['Connected to ctt-server.']);
		assert.deepStrictEqual(harness.errors, []);
	});

	test('should unbind only after the operator confirms', async () => {
		const declined = makeHarness({
			getBinding: () => bindingStub,
			confirmUnbind: async () => false,
		});
		await createSyncCommandFlows(declined.deps).unbindApiKey();
		assert.deepStrictEqual(declined.harness.infos, []);
		assert.strictEqual(declined.harness.refreshed, 0);

		const confirmed = makeHarness({ getBinding: () => bindingStub });
		await createSyncCommandFlows(confirmed.deps).unbindApiKey();
		assert.deepStrictEqual(confirmed.harness.infos, ['API key removed.']);
		assert.strictEqual(confirmed.harness.refreshed, 1);
	});

	test('should report sync completion as info', async () => {
		const { deps, harness } = makeHarness({ runSyncNow: async () => ({ outcome: 'completed' }) });
		await createSyncCommandFlows(deps).syncNow();
		assert.deepStrictEqual(harness.infos, ['Sync completed.']);
		assert.deepStrictEqual(harness.errors, []);
		assert.deepStrictEqual(harness.logs, []);
	});

	test('should report a fixed public failure and safe code when sync fails', async () => {
		const { deps, harness } = makeHarness({
			runSyncNow: async () => ({
				outcome: 'failed',
				error: new AppError({
					code: 'SYNC_AUTH_FAILED',
					message: 'raw /tmp/private detail',
					hint: 'secret hint',
				}),
			}),
		});
		await createSyncCommandFlows(deps).syncNow();
		assert.deepStrictEqual(harness.infos, []);
		assert.deepStrictEqual(harness.errors, [
			'The sync API key is invalid, expired, revoked, or missing the required scope. Create a new key and bind it.',
		]);
		assert.deepStrictEqual(harness.logs, ['Sync failed.']);
		assert.deepStrictEqual(harness.warnCodes, ['SYNC_AUTH_FAILED']);
		assert.ok(!JSON.stringify(harness).includes('/tmp/private'));
	});

	test('should report skipped sync outcomes with fixed messages', async () => {
		const cases: Array<{ result: SyncRunResult; info?: string; error?: string }> = [
			{ result: { outcome: 'skipped', reason: 'busy' }, info: 'A sync is already in progress.' },
			{ result: { outcome: 'skipped', reason: 'disabled' }, info: 'Cloud sync is disabled.' },
			{ result: { outcome: 'skipped', reason: 'disposed' }, info: 'Cloud sync is disabled.' },
			{
				result: { outcome: 'skipped', reason: 'unbound' },
				error: 'Cloud sync is not configured. Set the server URL and bind an API key.',
			},
		];
		for (const entry of cases) {
			const { deps, harness } = makeHarness({ runSyncNow: async () => entry.result });
			await createSyncCommandFlows(deps).syncNow();
			assert.deepStrictEqual(harness.infos, entry.info === undefined ? [] : [entry.info]);
			assert.deepStrictEqual(harness.errors, entry.error === undefined ? [] : [entry.error]);
			assert.deepStrictEqual(harness.logs, []);
		}
	});

	test('should convert a thrown sync failure into fixed public text', async () => {
		const { deps, harness } = makeHarness({
			runSyncNow: async () => {
				throw new Error('raw /tmp/path token=leaked-token');
			},
		});
		await createSyncCommandFlows(deps).syncNow();
		assert.deepStrictEqual(harness.errors, ['Code Time Tracker could not complete the request.']);
		assert.deepStrictEqual(harness.logs, ['Sync failed.']);
		assert.deepStrictEqual(harness.warnCodes, ['UNKNOWN']);
		assert.ok(!JSON.stringify(harness).includes('/tmp/path'));
	});

	test('should show the storage-disabled message when the binding is unavailable', async () => {
		const { deps, harness } = makeHarness({ getBinding: () => undefined });
		const flows = createSyncCommandFlows(deps);
		await flows.bindApiKey();
		await flows.testConnection();
		await flows.unbindApiKey();
		assert.deepStrictEqual(harness.errors, [
			'Code Time Tracker storage is disabled in this test mode.',
			'Code Time Tracker storage is disabled in this test mode.',
			'Code Time Tracker storage is disabled in this test mode.',
		]);
		assert.deepStrictEqual(harness.infos, []);
	});
});
