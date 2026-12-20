import * as assert from 'assert';
import { publicMessageForCode } from '../ui/public-errors';
import {
	SETTINGS_LABELS,
	TRANSIENT_STATUS_MS,
	TransientStatusTimer,
	buildDevicePill,
	buildPeriodOptions,
	buildSyncStatusRow,
	formatApiKeyStatus,
	formatResultText,
	formatSyncTimestamp,
	reconcilePersistedSyncEnabled,
	shouldPopulateForm,
	type StatusTimerScheduler,
} from '../webview/settings-render-model';

class FakeScheduler implements StatusTimerScheduler {
	private nextId = 0;
	readonly timers = new Map<number, { readonly callback: () => void; readonly delayMs: number }>();
	readonly cleared: number[] = [];

	setTimeout(callback: () => void, delayMs: number): unknown {
		this.nextId += 1;
		this.timers.set(this.nextId, { callback, delayMs });
		return this.nextId;
	}

	clearTimeout(handle: unknown): void {
		const id = handle as number;
		this.cleared.push(id);
		this.timers.delete(id);
	}

	fire(handle: number): void {
		const timer = this.timers.get(handle);
		this.timers.delete(handle);
		timer?.callback();
	}
}

suite('Settings render model', () => {
	test('should expose the exact plugin-aligned labels and help note', () => {
		assert.strictEqual(SETTINGS_LABELS.title, 'Code Time Tracker Settings');
		assert.strictEqual(SETTINGS_LABELS.testConnectionButton, 'Test connection');
		assert.strictEqual(SETTINGS_LABELS.getApiKeyButton, 'Get an API key');
		assert.strictEqual(SETTINGS_LABELS.bindButton, 'Bind pasted API key');
		assert.strictEqual(SETTINGS_LABELS.unbindButton, 'Unbind API key');
		assert.strictEqual(SETTINGS_LABELS.syncNowButton, 'Sync now');
		assert.strictEqual(SETTINGS_LABELS.saveButton, 'Save');
		assert.strictEqual(SETTINGS_LABELS.resetButton, 'Reset');
		assert.strictEqual(
			SETTINGS_LABELS.helpNote,
			'Keys are stored in VS Code SecretStorage and used with the SYNC scope. Create one at ctt-web → Settings → API keys.',
		);
	});

	test('should format the API key status line', () => {
		assert.strictEqual(formatApiKeyStatus(false), 'Not bound');
		assert.strictEqual(formatApiKeyStatus(false, 'cttak_Ab-_cd'), 'Not bound');
		assert.strictEqual(formatApiKeyStatus(true, 'cttak_Ab-_cd'), 'Bound (cttak_Ab-_cd…)');
		assert.strictEqual(formatApiKeyStatus(true), 'Bound');
	});

	test('should render the device pill only while bound', () => {
		assert.strictEqual(buildDevicePill(false, null), null);
		assert.strictEqual(buildDevicePill(false, 'registered'), null);
		assert.strictEqual(buildDevicePill(true, null), null);
		assert.deepStrictEqual(buildDevicePill(true, 'registered'), {
			text: 'Device registered',
			tone: 'ok',
		});
		assert.deepStrictEqual(buildDevicePill(true, 'revoked'), {
			text: 'Device revoked — re-bind or sync to re-register',
			tone: 'error',
		});
	});

	test('should format the local last sync time and fall back to Never', () => {
		assert.strictEqual(formatSyncTimestamp('2026-12-19T09:08:07'), '2026-12-19 09:08:07');
		assert.strictEqual(formatSyncTimestamp(undefined), 'Never');
		assert.strictEqual(formatSyncTimestamp('2026-12-19T09:08:07Z'), 'Never');
		assert.strictEqual(formatSyncTimestamp('2026-02-30T00:00:00'), 'Never');
		assert.strictEqual(formatSyncTimestamp(''), 'Never');
	});

	test('should build every sync row variant with pending and error text', () => {
		assert.deepStrictEqual(buildSyncStatusRow({ pendingCount: 0 }), {
			text: 'Last sync: Never • Pending: 0',
			hasError: false,
		});
		assert.deepStrictEqual(buildSyncStatusRow({ pendingCount: null }), {
			text: 'Last sync: Never • Pending: —',
			hasError: false,
		});
		assert.deepStrictEqual(
			buildSyncStatusRow({
				pendingCount: 7,
				lastSyncAt: '2026-12-19T09:08:07',
				lastErrorCode: 'SYNC_NETWORK',
			}),
			{
				text: `Last sync: 2026-12-19 09:08:07 • Pending: 7 • Last error: ${publicMessageForCode('SYNC_NETWORK')}`,
				hasError: true,
			},
		);
		assert.deepStrictEqual(
			buildSyncStatusRow({
				pendingCount: 1,
				lastSyncAt: '2026-12-19T09:08:07',
				lastErrorCode: 'SYNC_AUTH_FAILED',
			}),
			{
				text: `Last sync: 2026-12-19 09:08:07 • Pending: 1 • Last error: ${publicMessageForCode('SYNC_AUTH_FAILED')}`,
				hasError: true,
			},
		);
	});

	test('should prefix error results with text rather than relying on colour', () => {
		assert.strictEqual(formatResultText(true, 'Settings saved.'), 'Settings saved.');
		assert.strictEqual(formatResultText(false, 'Server is unreachable.'), 'Error: Server is unreachable.');
	});

	test('should list the five status bar periods with their labels', () => {
		assert.deepStrictEqual(
			buildPeriodOptions().map((option) => [option.value, option.label]),
			[
				['total', 'Total'],
				['today', 'Today'],
				['thisWeek', 'This Week'],
				['thisMonth', 'This Month'],
				['thisYear', 'This Year'],
			],
		);
	});

	test('should repopulate the form only when formRevision changes', () => {
		assert.strictEqual(shouldPopulateForm(-1, 1), true);
		assert.strictEqual(shouldPopulateForm(1, 1), false);
		assert.strictEqual(shouldPopulateForm(1, 2), true);
	});

	test('should reconcile a clean sync checkbox with persisted flips and keep a dirty draft', () => {
		// Clean checkbox: follows the persisted value in both directions.
		assert.strictEqual(
			reconcilePersistedSyncEnabled({ draftValue: false, previousPersisted: false, nextPersisted: true }),
			true,
		);
		assert.strictEqual(
			reconcilePersistedSyncEnabled({ draftValue: true, previousPersisted: true, nextPersisted: false }),
			false,
		);
		// Dirty draft: an unsaved toggle is preserved instead of following the persisted value.
		assert.strictEqual(
			reconcilePersistedSyncEnabled({ draftValue: true, previousPersisted: false, nextPersisted: false }),
			true,
		);
		assert.strictEqual(
			reconcilePersistedSyncEnabled({ draftValue: true, previousPersisted: false, nextPersisted: true }),
			true,
		);
		// Unchanged persisted value keeps the draft as-is.
		assert.strictEqual(
			reconcilePersistedSyncEnabled({ draftValue: false, previousPersisted: true, nextPersisted: true }),
			false,
		);
	});

	test('should auto-clear after the fixed delay and cancel on new message or dispose', () => {
		const scheduler = new FakeScheduler();
		const timer = new TransientStatusTimer(scheduler);
		let clears = 0;
		timer.schedule(() => {
			clears += 1;
		});
		const firstHandle = [...scheduler.timers.keys()][0];
		assert.strictEqual(scheduler.timers.get(firstHandle)?.delayMs, TRANSIENT_STATUS_MS);
		assert.strictEqual(timer.pending, true);

		// A new message replaces the pending timer and cancels the old handle.
		timer.schedule(() => {
			clears += 1;
		});
		assert.deepStrictEqual(scheduler.cleared, [firstHandle]);
		const secondHandle = [...scheduler.timers.keys()][0];
		scheduler.fire(secondHandle);
		assert.strictEqual(clears, 1);
		assert.strictEqual(timer.pending, false);

		// Disposal (page unload) cancels an armed timer so it never clears state later.
		timer.schedule(() => {
			clears += 1;
		});
		const thirdHandle = [...scheduler.timers.keys()][0];
		timer.cancel();
		assert.deepStrictEqual(scheduler.cleared, [firstHandle, thirdHandle]);
		assert.strictEqual(timer.pending, false);
		assert.strictEqual(clears, 1);
	});
});
