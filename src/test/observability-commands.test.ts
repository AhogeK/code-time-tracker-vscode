import * as assert from 'assert';
import type { DiagnosticsInput } from '../common/diagnostics';
import { AppError } from '../common/errors';
import type { SyncStatusSummary } from '../ui/sync-status-model';
import {
	buildDiagnosticsSyncState,
	buildSyncStatusInput,
	createObservabilityCommands,
	type ObservabilityCommandDeps,
} from '../ui/observability-commands';

const DIAGNOSTICS_INPUT: DiagnosticsInput = {
	extensionVersion: '0.9.0',
	vscodeVersion: '1.137.0',
	osDescription: 'darwin 24.0.0',
	storage: { status: 'disabled' },
	sync: {
		enabled: false,
		bound: false,
		serverConfigured: false,
		cursorResetPending: false,
		pendingBinding: 'none',
		pendingReplay: false,
		deviceState: 'not-registered',
	},
	logRecords: [],
};

const SYNC_SUMMARY: SyncStatusSummary = {
	kind: 'ok',
	tooltipLine: 'Sync: up to date',
	statusLine: 'Sync status: up to date.',
	deviceState: 'registered',
};

interface Harness {
	readonly copied: string[];
	readonly infos: string[];
	readonly errors: string[];
	readonly warnings: Array<{ message: string; detail?: unknown }>;
}

function makeHarness(overrides: Partial<ObservabilityCommandDeps> = {}): {
	readonly deps: ObservabilityCommandDeps;
	readonly harness: Harness;
} {
	const copied: string[] = [];
	const infos: string[] = [];
	const errors: string[] = [];
	const warnings: Array<{ message: string; detail?: unknown }> = [];
	const deps: ObservabilityCommandDeps = {
		collectDiagnostics: async () => DIAGNOSTICS_INPUT,
		getSyncStatus: async () => SYNC_SUMMARY,
		copy: async (text) => {
			copied.push(text);
		},
		showInfo: (message) => {
			infos.push(message);
		},
		showError: (message) => {
			errors.push(message);
		},
		logger: {
			warn: (message, detail) => {
				warnings.push(detail === undefined ? { message } : { message, detail });
			},
		},
		...overrides,
	};
	return { deps, harness: { copied, infos, errors, warnings } };
}

suite('Observability command flows', () => {
	test('should map bound and unbound status snapshots into sync status inputs', () => {
		assert.deepStrictEqual(buildSyncStatusInput(true, undefined), {
			syncEnabled: true,
			bound: false,
		});
		assert.deepStrictEqual(
			buildSyncStatusInput(true, {
				bound: true,
				lastSyncAt: '2026-12-19T04:05:06',
			}),
			{
				syncEnabled: true,
				bound: true,
				lastSyncAt: '2026-12-19T04:05:06',
			},
		);
	});

	test('should keep only error code and trace id from binding status errors', () => {
		const stored = {
			bound: true,
			lastError: {
				code: 'SYNC_NETWORK' as const,
				traceId: 'trace-1',
				staticUserMessage: 'tampered stored text',
			},
		};
		const input = buildSyncStatusInput(true, stored);
		assert.deepStrictEqual(input, {
			syncEnabled: true,
			bound: true,
			lastError: { code: 'SYNC_NETWORK', traceId: 'trace-1' },
		});
		assert.ok(!JSON.stringify(input).includes('staticUserMessage'));
		assert.ok(!JSON.stringify(input).includes('tampered stored text'));

		const withoutTrace = buildSyncStatusInput(false, {
			bound: true,
			lastError: { code: 'SYNC_AUTH_FAILED' },
		});
		assert.deepStrictEqual(withoutTrace, {
			syncEnabled: false,
			bound: true,
			lastError: { code: 'SYNC_AUTH_FAILED' },
		});
	});

	test('should build diagnostics sync state fields and derive device state', () => {
		const bound = buildDiagnosticsSyncState({
			syncEnabled: true,
			serverConfigured: true,
			status: {
				bound: true,
				lastSyncAt: '2026-12-19T04:05:06',
				lastError: { code: 'SYNC_NETWORK', traceId: 'trace-net' },
			},
			cursorResetPending: true,
			pendingBinding: 'valid',
			pendingReplay: true,
		});
		assert.deepStrictEqual(bound, {
			enabled: true,
			bound: true,
			serverConfigured: true,
			lastSyncAt: '2026-12-19T04:05:06',
			lastError: { code: 'SYNC_NETWORK', traceId: 'trace-net' },
			cursorResetPending: true,
			pendingBinding: 'valid',
			pendingReplay: true,
			deviceState: 'registered',
		});

		const unbound = buildDiagnosticsSyncState({
			syncEnabled: false,
			serverConfigured: false,
			cursorResetPending: false,
			pendingBinding: 'none',
			pendingReplay: false,
		});
		assert.deepStrictEqual(unbound, {
			enabled: false,
			bound: false,
			serverConfigured: false,
			cursorResetPending: false,
			pendingBinding: 'none',
			pendingReplay: false,
			deviceState: 'not-registered',
		});

		const stored = {
			bound: true,
			lastError: {
				code: 'SYNC_DEVICE_REVOKED' as const,
				staticUserMessage: 'raw server text',
			},
		};
		const revoked = buildDiagnosticsSyncState({
			syncEnabled: true,
			serverConfigured: true,
			status: stored,
			cursorResetPending: false,
			pendingBinding: 'invalid',
			pendingReplay: false,
		});
		assert.deepStrictEqual(revoked.lastError, { code: 'SYNC_DEVICE_REVOKED' });
		assert.strictEqual(revoked.deviceState, 'revoked');
		assert.ok(!JSON.stringify(revoked).includes('raw server text'));
	});

	test('should build the diagnostics report, copy it and confirm success', async () => {
		const { deps, harness } = makeHarness();
		await createObservabilityCommands(deps).copyDiagnostics();
		assert.strictEqual(harness.copied.length, 1);
		assert.ok(harness.copied[0].startsWith('Code Time Tracker Diagnostics\n'));
		assert.ok(harness.copied[0].includes('Storage: disabled'));
		assert.deepStrictEqual(harness.infos, ['Diagnostics copied.']);
		assert.deepStrictEqual(harness.errors, []);
		assert.deepStrictEqual(harness.warnings, []);
	});

	test('should log only a safe tag and show fixed text when copying diagnostics fails', async () => {
		const collectFailure = makeHarness({
			collectDiagnostics: async () => {
				throw new AppError({
					code: 'SYNC_SERVER',
					message: 'raw detail /tmp/private',
					traceId: 'trace-123',
				});
			},
		});
		await createObservabilityCommands(collectFailure.deps).copyDiagnostics();
		assert.deepStrictEqual(collectFailure.harness.infos, []);
		assert.deepStrictEqual(collectFailure.harness.errors, ['The diagnostics could not be copied.']);
		assert.deepStrictEqual(collectFailure.harness.warnings, [
			{ message: 'Copy diagnostics failed.', detail: 'SYNC_SERVER traceId=trace-123' },
		]);
		assert.ok(!JSON.stringify(collectFailure.harness).includes('/tmp/private'));

		const copyFailure = makeHarness({
			copy: async () => {
				throw new Error('clipboard unavailable');
			},
		});
		await createObservabilityCommands(copyFailure.deps).copyDiagnostics();
		assert.deepStrictEqual(copyFailure.harness.infos, []);
		assert.deepStrictEqual(copyFailure.harness.errors, ['The diagnostics could not be copied.']);
		assert.deepStrictEqual(copyFailure.harness.warnings, [
			{ message: 'Copy diagnostics failed.', detail: 'Error' },
		]);
		assert.ok(!JSON.stringify(copyFailure.harness).includes('clipboard unavailable'));
	});

	test('should show the sync status line from the summary', async () => {
		const { deps, harness } = makeHarness();
		await createObservabilityCommands(deps).showSyncStatus();
		assert.deepStrictEqual(harness.infos, ['Sync status: up to date.']);
		assert.deepStrictEqual(harness.errors, []);
		assert.deepStrictEqual(harness.warnings, []);
	});

	test('should report unavailable sync status when no summary exists', async () => {
		const { deps, harness } = makeHarness({ getSyncStatus: async () => undefined });
		await createObservabilityCommands(deps).showSyncStatus();
		assert.deepStrictEqual(harness.infos, ['Sync status: unavailable.']);
		assert.deepStrictEqual(harness.errors, []);
		assert.deepStrictEqual(harness.warnings, []);
	});

	test('should log a safe tag and show fixed text when sync status fails', async () => {
		const { deps, harness } = makeHarness({
			getSyncStatus: async () => {
				throw new AppError({
					code: 'DATABASE_ERROR',
					message: 'raw detail /tmp/private',
					traceId: 'trace-456',
				});
			},
		});
		await createObservabilityCommands(deps).showSyncStatus();
		assert.deepStrictEqual(harness.infos, []);
		assert.deepStrictEqual(harness.errors, ['Sync status is unavailable.']);
		assert.deepStrictEqual(harness.warnings, [
			{ message: 'Sync status failed.', detail: 'DATABASE_ERROR traceId=trace-456' },
		]);
		assert.ok(!JSON.stringify(harness).includes('/tmp/private'));

		const noLogger = makeHarness({
			logger: undefined,
			getSyncStatus: async () => {
				throw new Error('raw failure');
			},
		});
		await createObservabilityCommands(noLogger.deps).showSyncStatus();
		assert.deepStrictEqual(noLogger.harness.errors, ['Sync status is unavailable.']);
	});
});
