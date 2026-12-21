import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as vscode from 'vscode';
import { errorLogTag, type Logger } from '../common/logger';
import type { OwnerScope, SessionCheckpointInput } from '../storage/models';
import { classifyDocument, isMeaningfulChange } from './activity';
import { resolveProject } from './project';
import { SessionTracker, type ActiveSessionSnapshot, type ActivityTarget } from './tracker';

export interface TrackingStorage {
	saveSessionCheckpoint(input: SessionCheckpointInput, owner: OwnerScope): Promise<unknown>;
}

/** Starts and stops the idle scheduler; the host injects a manual one in tests. */
export interface TrackingScheduler {
	startInterval(callback: () => void, milliseconds: number): void;
	stopInterval(): void;
}

export interface TrackingControllerOptions {
	readonly storage: TrackingStorage;
	readonly logger: Logger;
	readonly clock?: () => Date;
	readonly idleThresholdMs: number | (() => number);
	readonly checkIntervalMs: number;
	readonly checkpointIntervalMs: number;
	readonly platform?: string;
	readonly ideVersion?: string;
	readonly ownerProvider?: () => OwnerScope;
	readonly isWritableFile?: (fsPath: string) => Promise<boolean>;
	readonly isWindowFocused?: () => boolean;
	readonly scheduler?: TrackingScheduler;
	/** Called when a new session opens so the UI can reload time persisted by other windows. */
	readonly onSessionStarted?: () => void;
	/** Called after a session checkpoint or final write lands in the database. */
	readonly onSessionPersisted?: () => void;
	/** Called when the window regains focus so other instances' persisted work shows up at once. */
	readonly onWindowActivated?: () => void;
}

interface WritableCacheEntry {
	readonly writable: boolean;
	readonly checkedAtMs: number;
}

const WRITABLE_CACHE_TTL_MS = 2_000;
const WRITABLE_CACHE_MAX_ENTRIES = 256;

function createDefaultScheduler(): TrackingScheduler {
	let handle: NodeJS.Timeout | undefined;
	return {
		startInterval: (callback, milliseconds) => {
			handle = setInterval(callback, milliseconds);
		},
		stopInterval: () => {
			clearInterval(handle);
			handle = undefined;
		},
	};
}

/** True when the file system error means the path does not exist. */
function isMissingFileError(error: unknown): boolean {
	return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}


/**
 * VS Code host adapter for the session tracker.
 *
 * The controller owns the event listeners, the idle scheduler and the write ordering. Every
 * event timestamp is captured synchronously when the event arrives, so ordering and durations
 * reflect the user's actions rather than the completion of asynchronous probes.
 */
export class TrackingController {
	private readonly options: TrackingControllerOptions;
	private readonly tracker: SessionTracker;
	private readonly scheduler: TrackingScheduler;
	private readonly writableCache = new Map<string, WritableCacheEntry>();
	private readonly reportedUnsupportedSchemes = new Set<string>();
	private disposables: vscode.Disposable[] = [];
	private intervalStarted = false;
	private queue: Promise<void> = Promise.resolve();
	private started = false;
	private disposed = false;
	private tickQueued = false;

	constructor(options: TrackingControllerOptions) {
		this.options = options;
		this.scheduler = options.scheduler ?? createDefaultScheduler();
		this.tracker = new SessionTracker({
			nextUuid: () => randomUUID(),
			persist: async (input, owner) => {
				await options.storage.saveSessionCheckpoint(input, owner);
				options.onSessionPersisted?.();
			},
			ownerProvider: options.ownerProvider ?? (() => ({ kind: 'unbound' })),
			idleThresholdMs: options.idleThresholdMs,
			checkpointIntervalMs: options.checkpointIntervalMs,
			platform: options.platform ?? process.platform,
			ideName: 'VSCode',
			ideVersion: options.ideVersion ?? vscode.version,
			onSessionStarted: () => options.onSessionStarted?.(),
			logger: {
				debug: (message) => options.logger.debug(message),
				warn: (message, error) => options.logger.warn(message, error),
			},
		});
	}

	/** Starts listening for editor activity. Calling it twice is a no-op. */
	start(): void {
		if (this.started || this.disposed) {
			return;
		}
		this.started = true;
		this.disposables.push(
			vscode.workspace.onDidChangeTextDocument((event) => {
				if (!isMeaningfulChange(event.contentChanges)) {
					return;
				}
				this.handleDocumentActivity(event.document);
			}),
			vscode.workspace.onDidSaveTextDocument((document) => {
				this.handleDocumentActivity(document);
			}),
			// Opening or focusing an editor is not coding activity: only typing, saving and
			// user-driven cursor movement are. JetBrains has no activity hook on project or
			// editor restore either, so viewing a file starts no session.
			vscode.window.onDidChangeTextEditorSelection((event) => {
				if (event.kind === undefined) {
					return;
				}
				this.handleDocumentActivity(event.textEditor.document);
			}),
			vscode.window.onDidChangeWindowState((state) => {
				if (!state.focused) {
					const atMs = this.nowMs();
					this.enqueue(() => this.tracker.handleWindowBlur(atMs));
					return;
				}
				this.options.onWindowActivated?.();
			}),
			vscode.workspace.onDidChangeWorkspaceFolders((event) => {
				if (event.removed.length === 0) {
					return;
				}
				const atMs = this.nowMs();
				const removedKeys = event.removed.map((folder) => folder.uri.toString());
				this.enqueue(() => this.tracker.handleProjectsRemoved(removedKeys, atMs));
			}),
		);
		this.scheduler.startInterval(() => {
			void this.tickIdle();
		}, this.options.checkIntervalMs);
		this.intervalStarted = true;
	}

	/** True while a session is still being tracked. */
	hasActiveSession(): boolean {
		return this.tracker.hasActiveSession();
	}

	/** Snapshot of the running session for live UI display, if any. */
	activeSession(): ActiveSessionSnapshot | undefined {
		return this.tracker.currentSession();
	}

	/** Runs the idle check: closes an idle session or writes a checkpoint. */
	async tickIdle(): Promise<void> {
		if (this.tickQueued) {
			return;
		}
		this.tickQueued = true;
		await this.enqueue(async () => {
			try {
				await this.tracker.tickIdle(this.nowMs());
			} finally {
				this.tickQueued = false;
			}
		});
	}

	/** Writes the current session and stops tracking. */
	async flush(): Promise<void> {
		await this.enqueue(() => this.tracker.flush(this.nowMs()));
	}

	/** Releases every listener and timer, then writes the current session. */
	async dispose(): Promise<void> {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		if (this.intervalStarted) {
			this.scheduler.stopInterval();
			this.intervalStarted = false;
		}
		for (const disposable of this.disposables) {
			disposable.dispose();
		}
		this.disposables = [];
		await this.flush();
	}

	private isFocused(): boolean {
		return this.options.isWindowFocused ? this.options.isWindowFocused() : vscode.window.state.focused;
	}

	private nowMs(): number {
		const clock = this.options.clock ?? (() => new Date());
		return clock().getTime();
	}

	/** Captures the event time now and queues the work in arrival order. */
	private handleDocumentActivity(document: vscode.TextDocument): void {
		if (this.disposed) {
			return;
		}
		const atMs = this.nowMs();
		const activeDocument = vscode.window.activeTextEditor?.document;
		if (!this.isFocused() || activeDocument !== document) {
			return;
		}
		const descriptor = {
			scheme: document.uri.scheme,
			isUntitled: document.isUntitled,
			isClosed: document.isClosed,
			languageId: document.languageId,
		};
		if (descriptor.scheme !== 'file' || descriptor.isUntitled) {
			this.reportUnsupportedScheme(descriptor.scheme);
			return;
		}
		const target = this.resolveTarget(document);
		this.enqueue(async () => {
			const writable = await this.isWritable(document.uri.fsPath);
			if (classifyDocument(descriptor, writable) !== 'trackable') {
				return;
			}
			await this.tracker.recordActivity(target, atMs);
		});
	}

	/** Logs once that a workspace scheme cannot be tracked, without naming any path. */
	private reportUnsupportedScheme(scheme: string): void {
		if (scheme === 'file' || scheme === 'untitled' || this.reportedUnsupportedSchemes.has(scheme)) {
			return;
		}
		this.reportedUnsupportedSchemes.add(scheme);
		this.options.logger.debug(`Documents with the '${scheme}' scheme are not tracked.`);
	}

	private resolveTarget(document: vscode.TextDocument): ActivityTarget {
		const folder = vscode.workspace.getWorkspaceFolder(document.uri);
		const resolved = resolveProject(
			folder ? { key: folder.uri.toString(), name: folder.name } : undefined,
			document.uri.fsPath,
		);
		return {
			projectKey: resolved.projectKey,
			projectName: resolved.projectName || 'Unknown',
			language: document.languageId,
		};
	}

	private async isWritable(fsPath: string): Promise<boolean> {
		if (this.options.isWritableFile) {
			return this.options.isWritableFile(fsPath);
		}
		const now = this.nowMs();
		const cached = this.writableCache.get(fsPath);
		if (cached && now - cached.checkedAtMs < WRITABLE_CACHE_TTL_MS) {
			return cached.writable;
		}
		let writable = false;
		let cacheable = true;
		try {
			await fs.access(fsPath, fs.constants.W_OK);
			writable = true;
		} catch (error) {
			writable = false;
			// A missing file can appear a moment later; do not cache that verdict.
			cacheable = !isMissingFileError(error);
		}
		if (!cacheable) {
			return false;
		}
		if (this.writableCache.size >= WRITABLE_CACHE_MAX_ENTRIES) {
			const oldest = this.writableCache.keys().next();
			if (!oldest.done) {
				this.writableCache.delete(oldest.value);
			}
		}
		this.writableCache.set(fsPath, { writable, checkedAtMs: now });
		return writable;
	}

	/** Serializes tracker calls so writes and session boundaries keep their order. */
	private enqueue(task: () => Promise<void>): Promise<void> {
		this.queue = this.queue.then(task).catch((error: unknown) => {
			this.options.logger.warn('Tracking task failed.');
			this.options.logger.debug(errorLogTag(error));
		});
		return this.queue;
	}
}
