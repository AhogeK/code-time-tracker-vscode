import { realpathSync } from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { getSettings } from './common/config';
import { AppError } from './common/errors';
import { createLogger, type Logger } from './common/logger';
import { currentDatabasePath } from './common/paths';
import { mapPlatform } from './common/platform';
import { StorageClient } from './storage/client';
import { TrackingController } from './tracking/controller';

export const SHOW_LOG_COMMAND = 'code-time-tracker-vscode.showLog';
export const OUTPUT_CHANNEL_NAME = 'Code Time Tracker';

const CHECK_INTERVAL_MS = 5_000;
const CHECKPOINT_INTERVAL_MS = 30_000;
const DEACTIVATE_BUDGET_MS = 4_000;

/** Test-only database override; never honoured outside the test extension mode. */
const TEST_DATABASE_PATH_VARIABLE = 'CTT_TEST_DATABASE_PATH';
/** Development-only database override; never honoured in production. */
const DEVELOPMENT_DATABASE_PATH_VARIABLE = 'CTT_DATABASE_PATH';

interface ExtensionState {
	readonly logger: Logger;
	readonly client?: StorageClient;
	readonly initialization?: Promise<void>;
}

let state: ExtensionState | undefined;
let activeController: TrackingController | undefined;
let activeDatabasePath: string | undefined;
let deactivating = false;

/**
 * Resolves the shared database path for the current extension mode.
 *
 * Production always uses the shared database. Development may point at another file explicitly.
 * The test mode only accepts a dedicated test path, so an automated run can never write into the
 * operator's real database.
 */
export function resolveDatabasePathForMode(
	mode: vscode.ExtensionMode,
	environment: NodeJS.ProcessEnv = process.env,
): string | undefined {
	if (mode === vscode.ExtensionMode.Test) {
		const candidate = environment[TEST_DATABASE_PATH_VARIABLE]?.trim();
		if (!candidate || !isSeparateFromSharedDatabase(candidate)) {
			return undefined;
		}
		return candidate;
	}
	if (mode === vscode.ExtensionMode.Development) {
		const candidate = environment[DEVELOPMENT_DATABASE_PATH_VARIABLE]?.trim();
		return candidate ? candidate : currentDatabasePath();
	}
	return currentDatabasePath();
}

/**
 * True when the candidate path provably differs from the shared database.
 *
 * Both sides are canonicalized (symlinks resolved, relative segments folded) before the
 * comparison, and any resolution error refuses the candidate: the guard must fail closed.
 */
export function isSeparateFromSharedDatabase(candidate: string, shared: string = currentDatabasePath()): boolean {
	try {
		return canonicalizePath(candidate) !== canonicalizePath(shared);
	} catch {
		return false;
	}
}

function canonicalizePath(target: string): string {
	const resolved = path.resolve(target);
	const suffix: string[] = [];
	let current = resolved;
	while (true) {
		try {
			const real = realpathSync(current);
			return suffix.length === 0 ? real : path.join(real, ...suffix.reverse());
		} catch {
			const parent = path.dirname(current);
			if (parent === current) {
				return resolved;
			}
			suffix.push(path.basename(current));
			current = parent;
		}
	}
}

export function activate(context: vscode.ExtensionContext): void {
	deactivating = false;
	const outputChannel = vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME, { log: true });
	const logger = createLogger(outputChannel);
	context.subscriptions.push(outputChannel);
	context.subscriptions.push(
		vscode.commands.registerCommand(SHOW_LOG_COMMAND, () => {
			outputChannel.show(true);
		}),
	);

	const databasePath = resolveDatabasePathForMode(context.extensionMode);
	activeDatabasePath = databasePath;
	if (!databasePath) {
		logger.debug('Tracking is disabled in the test extension mode without a dedicated test database.');
		state = { logger };
		return;
	}

	const client = new StorageClient(
		vscode.Uri.joinPath(context.extensionUri, 'dist', 'storage-worker.js').fsPath,
		databasePath,
	);
	const initialization = client
		.initialize()
		.then(() => {
			if (deactivating) {
				return;
			}
			const controller = new TrackingController({
				storage: client,
				logger,
				idleThresholdMs: () => getSettings().idleThresholdSeconds * 1000,
				checkIntervalMs: CHECK_INTERVAL_MS,
				checkpointIntervalMs: CHECKPOINT_INTERVAL_MS,
				platform: mapPlatform(process.platform),
			});
			context.subscriptions.push({
				dispose: () => {
					void controller.dispose();
				},
			});
			controller.start();
			activeController = controller;
			state = { logger, client, initialization };
			logger.info('Tracking is active.');
		})
		.catch((error: unknown) => {
			logger.warn(`Tracking is disabled because the shared database could not be opened (${describeStorageFailure(error)}).`);
			state = { logger, client };
		});

	state = { logger, client, initialization };
	logger.info(`Code Time Tracker extension activated (VS Code ${vscode.version})`);
}

/** True when the extension currently has a running tracking controller. */
export function isTrackingActive(): boolean {
	return activeController !== undefined;
}

/** The database path activate() selected, when tracking was started. */
export function selectedDatabasePath(): string | undefined {
	return activeDatabasePath;
}

export async function deactivate(): Promise<void> {
	deactivating = true;
	activeDatabasePath = undefined;
	const current = state;
	state = undefined;
	if (!current) {
		return;
	}
	await withBudget(async () => {
		await current.initialization;
	}, DEACTIVATE_BUDGET_MS);
	const controller = activeController;
	activeController = undefined;
	await withBudget(async () => {
		await controller?.dispose();
	}, DEACTIVATE_BUDGET_MS);
	await withBudget(async () => {
		await current.client?.dispose();
	}, DEACTIVATE_BUDGET_MS);
}

/** Formats a storage failure without leaking local paths. */
function describeStorageFailure(error: unknown): string {
	return error instanceof AppError ? `${error.code}: ${error.message}` : 'unknown error';
}

/** Runs a task with a hard time budget so deactivation never hangs the host. */
async function withBudget(task: () => Promise<void>, budgetMs: number): Promise<void> {
	let timer: NodeJS.Timeout | undefined;
	try {
		await Promise.race([
			task(),
			new Promise<void>((resolve) => {
				timer = setTimeout(resolve, budgetMs);
				timer.unref();
			}),
		]);
	} catch {
		// A failed flush must not block deactivation; the checkpointed part of the session survives.
	} finally {
		clearTimeout(timer);
	}
}
