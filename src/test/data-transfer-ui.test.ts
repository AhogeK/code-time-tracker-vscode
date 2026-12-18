import * as assert from 'assert';
import * as path from 'path';
import { AppError } from '../common/errors';
import { DataTransferError } from '../import-export/errors';
import {
	buildOpenDialogOptions,
	buildSaveDialogOptions,
	validateDateInput,
} from '../ui/data-transfer-vscode';
import {
	DATA_TRANSFER_BUSY_MESSAGE,
	INVALID_DATE_RANGE_MESSAGE,
	createDataTransferFlows,
	publicDataTransferMessage,
	type DataTransferFlowDeps,
} from '../ui/data-transfer';

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void } {
	let resolve: (value: T) => void = () => undefined;
	let reject: (reason: unknown) => void = () => undefined;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

interface Harness {
	readonly deps: DataTransferFlowDeps;
	readonly calls: string[];
	readonly serviceCalls: { method: string; args: unknown[] }[];
	readonly errors: string[];
	readonly infos: string[];
	readonly progressTitles: string[];
	readonly refreshes: number;
}

function harness(overrides: Partial<DataTransferFlowDeps> & {
	exportImpl?: (target: string, range?: unknown) => Promise<{ exported: number }>;
	importImpl?: (source: string) => Promise<{ total: number; imported: number; skipped: number; failed: number }>;
} = {}): Harness & { deps: DataTransferFlowDeps } {
	const calls: string[] = [];
	const serviceCalls: { method: string; args: unknown[] }[] = [];
	const errors: string[] = [];
	const infos: string[] = [];
	const progressTitles: string[] = [];
	let refreshes = 0;
	const deps: DataTransferFlowDeps = {
		service: {
			exportToFile: async (target, range) => {
				serviceCalls.push({ method: 'export', args: [target, range] });
				return overrides.exportImpl ? overrides.exportImpl(target, range) : { exported: 3 };
			},
			importFromFile: async (source) => {
				serviceCalls.push({ method: 'import', args: [source] });
				return overrides.importImpl
					? overrides.importImpl(source)
					: { total: 3, imported: 2, skipped: 1, failed: 0 };
			},
		},
		pickScope: async () => 'all',
		inputDate: async () => '2026-01-01',
		showSaveDialog: async (name) => {
			calls.push(`save:${name}`);
			return '/tmp/ctt-export.json';
		},
		showOpenDialog: async () => {
			calls.push('open');
			return '/tmp/ctt-import.json';
		},
		withProgress: async (title, task) => {
			progressTitles.push(title);
			return task();
		},
		showInfo: (message) => infos.push(message),
		showError: (message) => errors.push(message),
		refresh: async () => {
			refreshes += 1;
			return undefined;
		},
		...overrides,
	};
	return {
		deps,
		calls,
		serviceCalls,
		errors,
		infos,
		progressTitles,
		get refreshes(): number {
			return refreshes;
		},
	};
}

suite('Data transfer UI flow', () => {
	test('should export all sessions with the default file name and progress', async () => {
		const harnessed = harness();
		const flows = createDataTransferFlows(harnessed.deps);
		await flows.exportData();
		assert.deepStrictEqual(harnessed.serviceCalls, [{ method: 'export', args: ['/tmp/ctt-export.json', undefined] }]);
		assert.deepStrictEqual(harnessed.calls, ['save:code-time-export-all.json']);
		assert.deepStrictEqual(harnessed.progressTitles, ['Exporting Code Time Tracker data…']);
		assert.deepStrictEqual(harnessed.infos, ['Exported 3 session(s).']);
		assert.deepStrictEqual(harnessed.errors, []);
	});

	test('should export an inclusive date range with the matching default file name', async () => {
		const values: string[] = [];
		const harnessed = harness({
			pickScope: async () => 'range',
			inputDate: async (_prompt, _placeholder, value) => {
				values.push(value ?? '');
				return '2024-02-29';
			},
		});
		await createDataTransferFlows(harnessed.deps).exportData();
		assert.deepStrictEqual(values, ['', '2024-02-29']);
		assert.deepStrictEqual(harnessed.calls, ['save:code-time-export-2024-02-29-to-2024-02-29.json']);
		assert.deepStrictEqual(harnessed.serviceCalls, [
			{
				method: 'export',
				args: [
					'/tmp/ctt-export.json',
					{ startTime: '2024-02-29T00:00:00', endTime: '2024-03-01T00:00:00' },
				],
			},
		]);
	});

	test('should cancel without calling save or service at every dialog boundary', async () => {
		for (const [name, overrides] of [
			['scope', { pickScope: async () => undefined }],
			['start date', { pickScope: async () => 'range' as const, inputDate: async () => undefined }],
			[
				'end date',
				{
					pickScope: async () => 'range' as const,
					inputDate: async (_prompt: string, _placeholder: string, value?: string) =>
						value === undefined ? '2026-01-01' : undefined,
				},
			],
			['save dialog', { showSaveDialog: async () => undefined }],
			['open dialog', { showOpenDialog: async () => undefined }],
		] as Array<[string, Partial<DataTransferFlowDeps>]>) {
			const harnessed = harness(overrides);
			const flows = createDataTransferFlows(harnessed.deps);
			if (name === 'open dialog') {
				await flows.importData();
			} else {
				await flows.exportData();
			}
			assert.deepStrictEqual(harnessed.serviceCalls, [], name);
			assert.deepStrictEqual(harnessed.errors, [], name);
			assert.deepStrictEqual(harnessed.infos, [], name);
		}
	});

	test('should reject invalid or reversed date ranges before save dialog', async () => {
		for (const [startDate, endDate] of [
			['2026-02-29', '2026-03-01'],
			['2026-03-02', '2026-03-01'],
		]) {
			const harnessed = harness({
				pickScope: async () => 'range',
				inputDate: async (_prompt, _placeholder, value) =>
					value === undefined ? startDate : endDate,
				showSaveDialog: async () => {
					throw new Error('save dialog must not be called');
				},
			});
			await createDataTransferFlows(harnessed.deps).exportData();
			assert.deepStrictEqual(harnessed.errors, [INVALID_DATE_RANGE_MESSAGE]);
			assert.deepStrictEqual(harnessed.serviceCalls, []);
			assert.deepStrictEqual(harnessed.calls, []);
		}
	});

	test('should import, report counts and refresh surfaces', async () => {
		const harnessed = harness();
		await createDataTransferFlows(harnessed.deps).importData();
		assert.deepStrictEqual(harnessed.calls, ['open']);
		assert.deepStrictEqual(harnessed.progressTitles, ['Importing Code Time Tracker data…']);
		assert.deepStrictEqual(harnessed.infos, ['Imported 2 session(s), skipped 1 duplicate(s), failed 0.']);
		assert.strictEqual(harnessed.refreshes, 1);
	});

	test('should refresh surfaces after a partial import error and show its vetted message', async () => {
		const harnessed = harness({
			importImpl: async () => {
				throw new DataTransferError(
					'DATABASE_LOCKED',
					'Import stopped after importing 1000 of 1001 sessions. Retry to continue.',
					1000,
				);
			},
		});
		await createDataTransferFlows(harnessed.deps).importData();
		assert.strictEqual(harnessed.refreshes, 1);
		assert.deepStrictEqual(harnessed.errors, [
			'Import stopped after importing 1000 of 1001 sessions. Retry to continue.',
		]);
	});

	test('should project plain storage errors through the fixed public mapping', async () => {
		const harnessed = harness({
			exportImpl: async () => {
				throw new AppError({ code: 'DATABASE_LOCKED', message: 'locked path=/private/secret' });
			},
		});
		await createDataTransferFlows(harnessed.deps).exportData();
		assert.deepStrictEqual(harnessed.errors, ['The shared database is busy. Try again in a moment.']);
		assert.ok(!harnessed.errors[0].includes('/private/secret'));
	});

	test('should hide raw unknown errors and log only a fixed error object', async () => {
		const logged: unknown[] = [];
		const harnessed = harness({
			exportImpl: async () => {
				throw new Error('/private/path token=sensitive');
			},
			logger: {
				warn: (_message, error) => logged.push(error),
			},
		});
		await createDataTransferFlows(harnessed.deps).exportData();
		assert.deepStrictEqual(harnessed.errors, ['Code Time Tracker could not complete the request.']);
		assert.ok(logged[0] instanceof AppError);
		assert.ok(!(logged[0] as Error).message.includes('/private'));
		assert.ok(!(logged[0] as Error).message.includes('sensitive'));
	});

	test('should keep the class-first error projection for custom DataTransferError codes', () => {
		const custom = new DataTransferError('DATABASE_LOCKED', 'Import stopped after importing 1 of 2 sessions.', 1);
		assert.strictEqual(publicDataTransferMessage(custom), custom.message);
		assert.strictEqual(
			publicDataTransferMessage(new AppError({ code: 'DATABASE_LOCKED', message: 'raw message' })),
			'The shared database is busy. Try again in a moment.',
		);
	});

	test('should ignore overlapping transfer invocations and release the lock after cancel and errors', async () => {
		const gate = deferred<{ exported: number }>();
		const harnessed = harness({
			exportImpl: () => gate.promise,
		});
		const flows = createDataTransferFlows(harnessed.deps);
		const first = flows.exportData();
		await Promise.resolve();
		await flows.importData();
		assert.deepStrictEqual(harnessed.errors, [DATA_TRANSFER_BUSY_MESSAGE]);
		gate.resolve({ exported: 1 });
		await first;
		assert.deepStrictEqual(harnessed.infos, ['Exported 1 session(s).']);

		const canceled = harness({ pickScope: async () => undefined });
		const canceledFlows = createDataTransferFlows(canceled.deps);
		await canceledFlows.exportData();
		await canceledFlows.importData();
		assert.deepStrictEqual(canceled.serviceCalls, [{ method: 'import', args: ['/tmp/ctt-import.json'] }]);

		const failing = harness({
			exportImpl: async () => {
				throw new DataTransferError('EXPORT_FAILED', 'The export file could not be written.');
			},
		});
		const failingFlows = createDataTransferFlows(failing.deps);
		await failingFlows.exportData();
		await failingFlows.exportData();
		assert.strictEqual(failing.serviceCalls.length, 2);
	});

	test('should validate date input and build allowlisted file dialog options', () => {
		assert.strictEqual(validateDateInput('2024-02-29'), undefined);
		assert.strictEqual(validateDateInput(' 2024-02-29 '), undefined);
		assert.strictEqual(validateDateInput('2023-02-29'), 'Enter a valid date as YYYY-MM-DD.');
		const save = buildSaveDialogOptions('code-time-export-all.json', '/tmp/ctt-home');
		assert.strictEqual(save.defaultUri?.fsPath, path.join('/tmp/ctt-home', 'code-time-export-all.json'));
		assert.deepStrictEqual(save.filters, { 'JSON files': ['json'] });
		assert.strictEqual(save.saveLabel, 'Export');
		assert.strictEqual(save.title, 'Export Code Time Tracker data');
		const open = buildOpenDialogOptions();
		assert.deepStrictEqual(open.filters, { 'JSON files': ['json'] });
		assert.strictEqual(open.canSelectFiles, true);
		assert.strictEqual(open.canSelectFolders, false);
		assert.strictEqual(open.canSelectMany, false);
	});
});
