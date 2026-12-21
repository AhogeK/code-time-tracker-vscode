import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { AppError } from '../common/errors';
import { StorageClient } from '../storage/client';
import type { CodingSessionRecord } from '../storage/models';
import { TrackingController, type TrackingScheduler } from '../tracking/controller';
import { createFixtureDatabase } from './fixtures';

const WORKER_SCRIPT = path.join(__dirname, '..', '..', 'dist', 'storage-worker.js');

interface Harness {
	readonly controller: TrackingController;
	readonly client: StorageClient;
	readonly directory: string;
	readonly now: () => number;
	readonly advance: (milliseconds: number) => void;
	readonly warnings: string[];
	readonly warningTags: unknown[];
	readonly debugLogs: string[];
}

/** Manual scheduler so the host test never races a real interval timer. */
function manualScheduler(): TrackingScheduler {
	return {
		startInterval: () => undefined,
		stopInterval: () => undefined,
	};
}

async function withHarness(
	run: (harness: Harness) => Promise<void>,
	options: {
		readonly idleThresholdMs?: number;
		readonly failPersist?: () => AppError | undefined;
	} = {},
): Promise<void> {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ctt-p2-tracking-'));
	const databasePath = path.join(directory, 'coding_data.db');
	createFixtureDatabase(databasePath);
	const client = new StorageClient(WORKER_SCRIPT, databasePath);
	await client.initialize();
	let clock = Date.now();
	const warnings: string[] = [];
	const warningTags: unknown[] = [];
	const debugLogs: string[] = [];
	const controller = new TrackingController({
		storage: {
			saveSessionCheckpoint: async (input, owner) => {
				const failure = options.failPersist?.();
				if (failure) {
					throw failure;
				}
				return client.saveSessionCheckpoint(input, owner);
			},
		},
		logger: {
			trace: () => undefined,
			debug: (message: string) => debugLogs.push(message),
			info: () => undefined,
			warn: (message: string, error?: unknown) => {
				warnings.push(message);
				warningTags.push(error);
			},
			error: (message: string) => warnings.push(message),
		},
		clock: () => new Date(clock),
		idleThresholdMs: options.idleThresholdMs ?? 60_000,
		checkIntervalMs: 5_000,
		checkpointIntervalMs: 30_000,
		platform: 'macOS',
		ideVersion: vscode.version,
		isWindowFocused: () => true,
		scheduler: manualScheduler(),
	});
	try {
		await run({
			controller,
			client,
			directory,
			now: () => clock,
			advance: (milliseconds: number) => {
				clock += milliseconds;
			},
			warnings,
			warningTags,
			debugLogs,
		});
	} finally {
		await controller.dispose();
		await client.dispose();
		fs.rmSync(directory, { recursive: true, force: true });
	}
}

async function listRows(client: StorageClient): Promise<readonly CodingSessionRecord[]> {
	return client.listByTimeRange('2000-01-01T00:00:00', '2100-01-01T00:00:00', { kind: 'unbound' });
}

async function editActiveDocument(text: string): Promise<void> {
	const editor = vscode.window.activeTextEditor;
	assert.ok(editor, 'expected an active editor');
	await editor.edit((builder) => builder.insert(new vscode.Position(0, 0), text));
}

suite('Tracking controller in the extension host', () => {
	test('should record a session row for an edited file', async () => {
		await withHarness(async (harness) => {
			const filePath = path.join(harness.directory, 'main.ts');
			fs.writeFileSync(filePath, 'const value = 1;\n', 'utf8');
			const document = await vscode.workspace.openTextDocument(filePath);
			await vscode.window.showTextDocument(document);
			harness.controller.start();
			await editActiveDocument('const other = 2;\n');
			harness.advance(3_000);
			await vscode.window.activeTextEditor?.edit((builder) => builder.insert(new vscode.Position(0, 0), 'x'));
			await harness.controller.flush();
			const rows = await listRows(harness.client);
			assert.strictEqual(rows.length, 1);
			assert.strictEqual(rows[0].language, 'typescript');
			assert.strictEqual(rows[0].ideName, 'VSCode');
			assert.strictEqual(rows[0].platform, 'macOS');
			assert.ok(rows[0].endTime > rows[0].startTime);
			assert.strictEqual(rows[0].projectName, path.basename(harness.directory));
			assert.ok(harness.debugLogs.includes('Coding session started (language=typescript).'));
			assert.ok(
				harness.debugLogs.some((line) =>
					/^Coding session flushed \(duration=\d+s, language=typescript\)\.$/.test(line),
				),
			);
			const combinedLogs = [...harness.debugLogs, ...harness.warnings].join('\n');
			assert.ok(!combinedLogs.includes(path.basename(harness.directory)));
			assert.ok(!combinedLogs.includes(harness.directory));
		});
	});

	test('should warn without project names or paths and pass only the error tag', async () => {
		await withHarness(
			async (harness) => {
				const filePath = path.join(harness.directory, 'main.ts');
				fs.writeFileSync(filePath, 'const value = 1;\n', 'utf8');
				const document = await vscode.workspace.openTextDocument(filePath);
				await vscode.window.showTextDocument(document);
				harness.controller.start();
				await editActiveDocument('const other = 2;\n');
				harness.advance(2_000);
				await harness.controller.flush();
				assert.deepStrictEqual(harness.warnings, [
					'Dropped a coding session after a permanent storage error.',
				]);
				assert.deepStrictEqual(harness.warningTags, ['SESSION_CONFLICT']);
				const combinedLogs = [...harness.debugLogs, ...harness.warnings].join('\n');
				assert.ok(!combinedLogs.includes(path.basename(harness.directory)));
				assert.ok(!combinedLogs.includes(harness.directory));
				assert.ok(!combinedLogs.includes('raw private detail'));
			},
			{
				failPersist: () => new AppError({ code: 'SESSION_CONFLICT', message: 'raw private detail' }),
			},
		);
	});

	test('should not record untitled documents', async () => {
		await withHarness(async (harness) => {
			const document = await vscode.workspace.openTextDocument({ content: 'scratch', language: 'plaintext' });
			await vscode.window.showTextDocument(document);
			harness.controller.start();
			await editActiveDocument('more');
			await harness.controller.flush();
			const rows = await listRows(harness.client);
			assert.strictEqual(rows.length, 0);
		});
	});

	test('should not record read-only files', async () => {
		await withHarness(async (harness) => {
			const filePath = path.join(harness.directory, 'readonly.ts');
			fs.writeFileSync(filePath, 'const value = 1;\n', 'utf8');
			fs.chmodSync(filePath, 0o444);
			const document = await vscode.workspace.openTextDocument(filePath);
			await vscode.window.showTextDocument(document);
			harness.controller.start();
			await editActiveDocument('const other = 2;\n');
			await harness.controller.flush();
			const rows = await listRows(harness.client);
			assert.strictEqual(rows.length, 0);
		});
	});

	test('should split the session when the language changes', async () => {
		await withHarness(async (harness) => {
			const typescriptPath = path.join(harness.directory, 'main.ts');
			const javaPath = path.join(harness.directory, 'Main.java');
			fs.writeFileSync(typescriptPath, 'const value = 1;\n', 'utf8');
			fs.writeFileSync(javaPath, 'class Main {}\n', 'utf8');
			const typescript = await vscode.workspace.openTextDocument(typescriptPath);
			await vscode.window.showTextDocument(typescript);
			harness.controller.start();
			await editActiveDocument('const other = 2;\n');
			harness.advance(2_000);
			const java = await vscode.workspace.openTextDocument(javaPath);
			await vscode.window.showTextDocument(java);
			harness.advance(2_000);
			await editActiveDocument('class Other {}\n');
			harness.advance(2_000);
			await harness.controller.flush();
			const rows = await listRows(harness.client);
			assert.strictEqual(rows.length, 2);
			assert.deepStrictEqual(
				rows.map((row) => row.language),
				['typescript', 'java'],
			);
		});
	});

	test('should finalize an idle session at the last activity plus the threshold', async () => {
		await withHarness(
			async (harness) => {
				const filePath = path.join(harness.directory, 'main.ts');
				fs.writeFileSync(filePath, 'const value = 1;\n', 'utf8');
				const document = await vscode.workspace.openTextDocument(filePath);
				await vscode.window.showTextDocument(document);
				harness.controller.start();
				await editActiveDocument('const other = 2;\n');
				harness.advance(90_000);
				await harness.controller.tickIdle();
				const rows = await listRows(harness.client);
				assert.strictEqual(rows.length, 1);
				const start = new Date(rows[0].startTime.replace(' ', 'T')).getTime();
				const end = new Date(rows[0].endTime.replace(' ', 'T')).getTime();
				assert.strictEqual(end - start, 60_000);
				assert.strictEqual(harness.controller.hasActiveSession(), false);
			},
			{ idleThresholdMs: 60_000 },
		);
	});

	test('should keep one row across a checkpoint and the final write', async () => {
		await withHarness(async (harness) => {
			const filePath = path.join(harness.directory, 'main.ts');
			fs.writeFileSync(filePath, 'const value = 1;\n', 'utf8');
			const document = await vscode.workspace.openTextDocument(filePath);
			await vscode.window.showTextDocument(document);
			harness.controller.start();
			await editActiveDocument('const other = 2;\n');
			harness.advance(2_000);
			await editActiveDocument('const more = 3;\n');
			harness.advance(31_000);
			await harness.controller.tickIdle();
			const afterCheckpoint = await listRows(harness.client);
			assert.strictEqual(afterCheckpoint.length, 1);
			harness.advance(1_000);
			await harness.controller.flush();
			const afterFlush = await listRows(harness.client);
			assert.strictEqual(afterFlush.length, 1);
			assert.strictEqual(afterFlush[0].sessionUuid, afterCheckpoint[0].sessionUuid);
			assert.ok(afterFlush[0].endTime > afterCheckpoint[0].endTime);
		});
	});

	test('should split the session when the project changes', async () => {
		await withHarness(async (harness) => {
			const firstDir = path.join(harness.directory, 'first');
			const secondDir = path.join(harness.directory, 'second');
			fs.mkdirSync(firstDir);
			fs.mkdirSync(secondDir);
			const firstPath = path.join(firstDir, 'main.ts');
			const secondPath = path.join(secondDir, 'other.ts');
			fs.writeFileSync(firstPath, 'const value = 1;\n', 'utf8');
			fs.writeFileSync(secondPath, 'const other = 1;\n', 'utf8');
			const first = await vscode.workspace.openTextDocument(firstPath);
			await vscode.window.showTextDocument(first);
			harness.controller.start();
			await editActiveDocument('const a = 2;\n');
			harness.advance(2_000);
			const second = await vscode.workspace.openTextDocument(secondPath);
			await vscode.window.showTextDocument(second);
			harness.advance(2_000);
			await editActiveDocument('const b = 2;\n');
			harness.advance(2_000);
			await harness.controller.flush();
			const rows = await listRows(harness.client);
			assert.strictEqual(rows.length, 2);
			assert.deepStrictEqual(
				rows.map((row) => row.projectName),
				['first', 'second'],
			);
		});
	});

	test('should not start a session when a file is opened without interaction', async () => {
		await withHarness(async (harness) => {
			const filePath = path.join(harness.directory, 'read.ts');
			fs.writeFileSync(filePath, 'const value = 1;\n', 'utf8');
			harness.controller.start();
			const document = await vscode.workspace.openTextDocument(filePath);
			await vscode.window.showTextDocument(document);
			harness.advance(5_000);
			await harness.controller.tickIdle();
			assert.strictEqual(harness.controller.hasActiveSession(), false);
			assert.strictEqual((await listRows(harness.client)).length, 0);
		});
	});

	test('should start a session when the cursor is moved by a command', async () => {
		await withHarness(async (harness) => {
			const filePath = path.join(harness.directory, 'move.ts');
			fs.writeFileSync(filePath, 'const value = 1;\nconst other = 2;\n', 'utf8');
			const document = await vscode.workspace.openTextDocument(filePath);
			await vscode.window.showTextDocument(document);
			harness.controller.start();
			await vscode.commands.executeCommand('cursorMove', { to: 'down', by: 'line', value: 1 });
			harness.advance(2_000);
			await harness.controller.flush();
			const rows = await listRows(harness.client);
			assert.strictEqual(rows.length, 1);
		});
	});

	test('should release timers and listeners on dispose', async () => {
		await withHarness(async (harness) => {
			const filePath = path.join(harness.directory, 'main.ts');
			fs.writeFileSync(filePath, 'const value = 1;\n', 'utf8');
			const document = await vscode.workspace.openTextDocument(filePath);
			await vscode.window.showTextDocument(document);
			harness.controller.start();
			await editActiveDocument('const other = 2;\n');
			harness.advance(3_000);
			await harness.controller.dispose();
			await harness.controller.dispose();
			harness.advance(120_000);
			await harness.controller.tickIdle();
			const rows = await listRows(harness.client);
			assert.strictEqual(rows.length, 1);
			assert.strictEqual(harness.controller.hasActiveSession(), false);
		});
	});
});
