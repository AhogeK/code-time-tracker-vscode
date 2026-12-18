import * as assert from 'assert';
import type { SyncRunResult } from '../sync/coordinator';
import type { SyncTriggerSource } from '../sync/scheduler';
import { createSyncAutomation } from '../sync/wiring';

interface ConfigEvent {
	affectsConfiguration(section: string): boolean;
}

function makeHarness(options: {
	enabled?: boolean;
	triggerNow?: (source: SyncTriggerSource) => Promise<SyncRunResult>;
} = {}) {
	let enabled = options.enabled ?? true;
	let project: string | undefined;
	const configListeners: Array<(event: ConfigEvent) => void> = [];
	const editorListeners: Array<() => void> = [];
	const reschedules: number[] = [];
	const triggers: SyncTriggerSource[] = [];
	const disposed = { config: 0, editor: 0 };
	const logs: Array<{ message: string; detail?: unknown }> = [];
	const queriedSections: string[] = [];
	const scheduler = {
		reschedule(): void {
			reschedules.push(1);
		},
		async triggerNow(source: SyncTriggerSource): Promise<SyncRunResult> {
			triggers.push(source);
			if (options.triggerNow !== undefined) {
				return await options.triggerNow(source);
			}
			return { outcome: 'completed' };
		},
	};
	const automation = createSyncAutomation({
		scheduler,
		getSettings: () => ({ syncEnabled: enabled }),
		resolveProjectName: () => project,
		onConfigurationChanged(listener) {
			configListeners.push(listener);
			return {
				dispose() {
					disposed.config += 1;
				},
			};
		},
		onActiveEditorChanged(listener) {
			editorListeners.push(listener);
			return {
				dispose() {
					disposed.editor += 1;
				},
			};
		},
		logger: {
			warn(message, detail) {
				logs.push(detail === undefined ? { message } : { message, detail });
			},
		},
	});
	const emitConfig = (matches: boolean): void => {
		const event: ConfigEvent = {
			affectsConfiguration(section) {
				queriedSections.push(section);
				return matches;
			},
		};
		for (const listener of configListeners) {
			listener(event);
		}
	};
	const emitEditor = (): void => {
		for (const listener of editorListeners) {
			listener();
		}
	};
	return {
		automation,
		reschedules,
		triggers,
		disposed,
		logs,
		queriedSections,
		setEnabled(value: boolean) {
			enabled = value;
		},
		setProject(value: string | undefined) {
			project = value;
		},
		emitConfig,
		emitEditor,
	};
}

async function flushMicrotasks(): Promise<void> {
	await Promise.resolve();
	await Promise.resolve();
}

suite('Sync automation wiring', () => {
	test('should reschedule on sync config changes and trigger only when enabled', () => {
		const harness = makeHarness({ enabled: true });
		harness.emitConfig(false);
		assert.strictEqual(harness.reschedules.length, 0);
		assert.deepStrictEqual(harness.triggers, []);
		assert.deepStrictEqual(harness.queriedSections, ['codeTimeTracker.sync']);

		harness.emitConfig(true);
		assert.strictEqual(harness.reschedules.length, 1);
		assert.deepStrictEqual(harness.triggers, ['settings']);

		harness.setEnabled(false);
		harness.emitConfig(true);
		assert.strictEqual(harness.reschedules.length, 2);
		assert.deepStrictEqual(harness.triggers, ['settings']);
	});

	test('should trigger project sync only when the resolved project changes to a defined value', () => {
		const harness = makeHarness();
		harness.emitEditor();
		assert.deepStrictEqual(harness.triggers, []);

		harness.setProject('project-alpha');
		harness.emitEditor();
		assert.deepStrictEqual(harness.triggers, ['project']);

		harness.emitEditor();
		assert.deepStrictEqual(harness.triggers, ['project']);

		harness.setProject(undefined);
		harness.emitEditor();
		assert.deepStrictEqual(harness.triggers, ['project']);

		harness.setProject('project-alpha');
		harness.emitEditor();
		assert.deepStrictEqual(harness.triggers, ['project']);

		harness.setProject('project-beta');
		harness.emitEditor();
		assert.deepStrictEqual(harness.triggers, ['project', 'project']);
	});

	test('should reschedule and trigger bind sync on notifyBound', () => {
		const harness = makeHarness();
		harness.automation.notifyBound();
		assert.strictEqual(harness.reschedules.length, 1);
		assert.deepStrictEqual(harness.triggers, ['bind']);
	});

	test('should dispose both listeners exactly once', () => {
		const harness = makeHarness();
		harness.automation.dispose();
		assert.deepStrictEqual(harness.disposed, { config: 1, editor: 1 });
	});

	test('should catch and log rejected or thrown triggers without unhandled rejection', async () => {
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown): void => {
			unhandled.push(reason);
		};
		process.on('unhandledRejection', onUnhandled);
		try {
			const rejecting = makeHarness({
				triggerNow: async () => {
					throw new Error('trigger failed at /tmp/private parent');
				},
			});
			rejecting.emitConfig(true);
			rejecting.automation.notifyBound();
			await flushMicrotasks();
			assert.deepStrictEqual(rejecting.triggers, ['settings', 'bind']);
			assert.deepStrictEqual(rejecting.logs, [
				{ message: 'Sync trigger failed.', detail: 'settings' },
				{ message: 'Sync trigger failed.', detail: 'bind' },
			]);
			assert.ok(!JSON.stringify(rejecting.logs).includes('/tmp/private'));

			const throwing = makeHarness({
				triggerNow: () => {
					throw new Error('synchronous trigger failure');
				},
			});
			throwing.setProject('project-alpha');
			throwing.emitEditor();
			await flushMicrotasks();
			assert.deepStrictEqual(throwing.triggers, ['project']);
			assert.deepStrictEqual(throwing.logs, [
				{ message: 'Sync trigger failed.', detail: 'project' },
			]);
		} finally {
			process.off('unhandledRejection', onUnhandled);
		}
		assert.deepStrictEqual(unhandled, []);
	});
});
