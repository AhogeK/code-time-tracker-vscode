import * as assert from 'assert';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { DataTransferError } from '../import-export/errors';
import {
	TRANSFER_WORKER_TIMEOUT_MS,
	createWorkerTransferRunner,
	type TransferLimits,
} from '../import-export/worker-client';

const LIMITS: TransferLimits = { maxBytes: 1024, maxSessions: 10 };

function withWorkerScript(source: string, run: (scriptPath: string) => Promise<void>): Promise<void> {
	const directory = mkdtempSync(join(tmpdir(), 'ctt-transfer-worker-'));
	const scriptPath = join(directory, 'fixture-worker.js');
	writeFileSync(scriptPath, source, 'utf8');
	return run(scriptPath).finally(() => {
		rmSync(directory, { recursive: true, force: true });
	});
}

function workerSource(body: string): string {
	return `const { parentPort } = require('worker_threads');\nparentPort.on('message', () => {\n${body}\n});\n`;
}

function isExpectedDataTransferError(code: string, message: string): (error: unknown) => boolean {
	return (error: unknown) =>
		error instanceof DataTransferError && error.code === code && error.message === message;
}

suite('Data transfer worker client', () => {
	test('should default to the documented timeout and fail hung workers safely', async () => {
		assert.strictEqual(TRANSFER_WORKER_TIMEOUT_MS, 30_000);
		await withWorkerScript(workerSource('setInterval(() => {}, 1000);'), async (scriptPath) => {
			const runner = createWorkerTransferRunner(scriptPath, { timeoutMs: 100 });
			await assert.rejects(
				() => runner.readImportFile('/unused/input.json', LIMITS),
				isExpectedDataTransferError('UNKNOWN', 'The data transfer timed out.'),
			);
		});
	});

	test('should fail closed on malformed worker responses', async () => {
		await withWorkerScript(workerSource("parentPort.postMessage('not-a-result');"), async (scriptPath) => {
			const runner = createWorkerTransferRunner(scriptPath);
			await assert.rejects(
				() => runner.readImportFile('/unused/input.json', LIMITS),
				isExpectedDataTransferError('UNKNOWN', 'The data transfer returned an invalid response.'),
			);
		});
	});

	test('should revalidate import payloads and reject path-bearing worker failure text', async () => {
		const malformedSuccess = JSON.stringify({
			ok: true,
			value: {
				exportVersion: '1.0',
				exportTime: '2026-01-01T00:00:00',
				totalSessions: 1,
				sessions: [{ bad: true }],
			},
		});
		await withWorkerScript(workerSource(`parentPort.postMessage(${malformedSuccess});`), async (scriptPath) => {
			const runner = createWorkerTransferRunner(scriptPath);
			await assert.rejects(
				() => runner.readImportFile('/unused/input.json', LIMITS),
				isExpectedDataTransferError('UNKNOWN', 'The data transfer returned an invalid response.'),
			);
		});
		const pathBearingFailure = JSON.stringify({
			ok: false,
			code: 'IMPORT_INVALID',
			message: '/private/sensitive-worker-path',
		});
		await withWorkerScript(workerSource(`parentPort.postMessage(${pathBearingFailure});`), async (scriptPath) => {
			const runner = createWorkerTransferRunner(scriptPath);
			await assert.rejects(
				() => runner.readImportFile('/unused/input.json', LIMITS),
				isExpectedDataTransferError('UNKNOWN', 'The data transfer returned an invalid response.'),
			);
		});
	});

	test('should hide raw worker error text and paths', async () => {
		await withWorkerScript(workerSource("throw new Error('/private/sensitive-worker-error');"), async (scriptPath) => {
			const runner = createWorkerTransferRunner(scriptPath);
			await assert.rejects(
				() => runner.buildExportJson([], Date.now(), LIMITS),
				(error: unknown) =>
					error instanceof DataTransferError &&
					error.code === 'UNKNOWN' &&
					error.message === 'The data transfer could not be completed.' &&
					!error.message.includes('sensitive-worker-error'),
			);
		});
	});

	test('should hide non-zero worker exits', async () => {
		await withWorkerScript(workerSource('process.exit(3);'), async (scriptPath) => {
			const runner = createWorkerTransferRunner(scriptPath);
			await assert.rejects(
				() => runner.buildExportJson([], Date.now(), LIMITS),
				isExpectedDataTransferError('UNKNOWN', 'The data transfer could not be completed.'),
			);
		});
	});

	test('should keep the extension host alive when a resource-limited worker runs out of memory', async () => {
		await withWorkerScript(
			workerSource('const a = []; while (true) { a.push(new Array(1024 * 1024).fill(1)); }'),
			async (scriptPath) => {
				const runner = createWorkerTransferRunner(scriptPath, {
					timeoutMs: 10_000,
					resourceLimits: { maxOldGenerationSizeMb: 16, maxYoungGenerationSizeMb: 8 },
				});
				await assert.rejects(
					() => runner.readImportFile('/unused/input.json', LIMITS),
					(error: unknown) =>
						error instanceof DataTransferError &&
						error.code === 'UNKNOWN' &&
						error.message.length > 0 &&
						error.message.length <= 300,
				);
			},
		);
	});
});
