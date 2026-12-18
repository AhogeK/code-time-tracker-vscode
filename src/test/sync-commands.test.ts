import * as assert from 'assert';
import { AppError } from '../common/errors';
import { createSyncCommandFlows, type SyncCommandFlowsDeps } from '../ui/sync-commands';

interface Harness {
	readonly infos: string[];
	readonly errors: string[];
	readonly warnings: string[];
	readonly logs: string[];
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
		unavailableMessage: 'Code Time Tracker storage is disabled in this test mode.',
		logger: {
			warn: (message) => {
				logs.push(message);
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
