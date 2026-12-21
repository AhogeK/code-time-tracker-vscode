import { AppError } from '../common/errors';
import { errorLogTag } from '../common/logger';
import type { OwnerScope, SessionCheckpointInput } from '../storage/models';
import { formatLocalDateTime } from '../storage/time';

export interface ActivityTarget {
	readonly projectKey: string;
	readonly projectName: string;
	readonly language: string;
}

export interface ActiveSessionSnapshot {
	readonly projectName: string;
	readonly startTimeMs: number;
	readonly lastActivityMs: number;
	/** End of the last checkpoint written for this session; the summary already includes it. */
	readonly lastPersistedEndMs?: number;
}

export interface TrackerLogger {
	debug(message: string): void;
	warn(message: string, error?: unknown): void;
}

export interface SessionTrackerOptions {
	readonly nextUuid: () => string;
	readonly persist: (input: SessionCheckpointInput, owner: OwnerScope) => Promise<void>;
	readonly ownerProvider: () => OwnerScope;
	readonly idleThresholdMs: number | (() => number);
	readonly checkpointIntervalMs: number;
	readonly platform: string;
	readonly ideName: string;
	readonly ideVersion?: string;
	readonly logger: TrackerLogger;
	/** Called when a new session opens, before any checkpoint; the UI reloads the database then. */
	readonly onSessionStarted?: () => void;
}

interface ActiveSession {
	readonly sessionUuid: string;
	readonly projectKey: string;
	readonly projectName: string;
	readonly language: string;
	readonly startTimeMs: number;
	endTimeMs: number;
	lastActivityMs: number;
	lastCheckpointMs: number;
	lastPersistedEndMs?: number;
}

interface PendingWrite {
	readonly session: ActiveSession;
	readonly endTimeMs: number;
}

/** Outcome of one persistence attempt. */
type WriteOutcome =
	| { readonly kind: 'written' }
	| { readonly kind: 'dropped' }
	| { readonly kind: 'skipped' }
	| { readonly kind: 'retry'; readonly code: string };

/**
 * Only a locked database and a failed worker call are retried. Every other error code is
 * treated as permanent so a broken row or a bad argument cannot fill the retry queue forever.
 */
const TRANSIENT_ERROR_CODES: ReadonlySet<string> = new Set(['DATABASE_LOCKED', 'DATABASE_ERROR', 'UNKNOWN']);

/** Upper bound for queued writes so a database outage cannot grow memory without limit. */
const MAX_PENDING_WRITES = 64;

/**
 * True when both timestamps fall into the same wall-clock second.
 *
 * The shared database stores local time at second precision, so a session shorter than a
 * second cannot be represented and is dropped instead of being written as a degenerate row.
 */
export function isDegenerateInterval(startTimeMs: number, endTimeMs: number): boolean {
	return formatLocalDateTime(new Date(startTimeMs)) === formatLocalDateTime(new Date(endTimeMs));
}

function isTransientFailure(error: unknown): boolean {
	return error instanceof AppError && TRANSIENT_ERROR_CODES.has(error.code);
}

function errorCode(error: unknown): string {
	return error instanceof AppError ? error.code : 'UNKNOWN';
}

/**
 * Pure session state machine.
 *
 * It owns no VS Code API: the host adapter feeds it activity targets and event timestamps, and
 * the machine decides when a session ends and what gets persisted. Timestamps are epoch
 * milliseconds; the storage layer converts them to the shared local-time text format.
 */
export class SessionTracker {
	private readonly options: SessionTrackerOptions;
	private active: ActiveSession | undefined;
	private readonly pendingWrites: PendingWrite[] = [];
	private readonly warnedFailures = new Set<string>();
	private droppedPendingWrites = 0;

	constructor(options: SessionTrackerOptions) {
		this.options = options;
	}

	/** The idle threshold, re-read on every use so a settings change applies to the next check. */
	private idleThresholdMs(): number {
		const threshold = this.options.idleThresholdMs;
		return typeof threshold === 'function' ? threshold() : threshold;
	}

	hasActiveSession(): boolean {
		return this.active !== undefined;
	}

	/** Snapshot of the session being tracked, for the live status bar display. */
	currentSession(): ActiveSessionSnapshot | undefined {
		const active = this.active;
		if (active === undefined) {
			return undefined;
		}
		return {
			projectName: active.projectName,
			startTimeMs: active.startTimeMs,
			lastActivityMs: active.lastActivityMs,
			...(active.lastPersistedEndMs === undefined ? {} : { lastPersistedEndMs: active.lastPersistedEndMs }),
		};
	}

	/** Ends the session when its workspace folder is removed, mirroring a closed project. */
	async handleProjectsRemoved(removedKeys: readonly string[], nowMs: number): Promise<void> {
		await this.retryPendingWrites();
		const current = this.active;
		if (current === undefined || !removedKeys.includes(current.projectKey)) {
			return;
		}
		await this.finalize(current, Math.min(nowMs, current.lastActivityMs + this.idleThresholdMs()));
	}

	/** Number of finalized sessions that still wait for a successful write. */
	pendingWriteCount(): number {
		return this.pendingWrites.length;
	}

	/** Number of queued writes that were dropped because the queue reached its bound. */
	droppedPendingWriteCount(): number {
		return this.droppedPendingWrites;
	}

	/** Records activity for a target and finalizes a previous session when the target changed. */
	async recordActivity(target: ActivityTarget, atMs: number): Promise<void> {
		const current = this.active;
		if (!current) {
			this.start(target, atMs);
			return;
		}
		const idleGap = atMs - current.lastActivityMs;
		if (idleGap >= this.idleThresholdMs()) {
			await this.finalize(current, current.lastActivityMs + this.idleThresholdMs());
			this.start(target, atMs);
			return;
		}
		if (current.projectKey !== target.projectKey || current.language !== target.language) {
			await this.finalize(current, Math.min(atMs, current.lastActivityMs + this.idleThresholdMs()));
			this.start(target, atMs);
			return;
		}
		current.endTimeMs = atMs;
		current.lastActivityMs = atMs;
	}

	/** Closes an idle session and writes a checkpoint for a still-running session. */
	async tickIdle(nowMs: number): Promise<void> {
		await this.retryPendingWrites();
		const current = this.active;
		if (!current) {
			return;
		}
		if (nowMs - current.lastActivityMs >= this.idleThresholdMs()) {
			await this.finalize(current, current.lastActivityMs + this.idleThresholdMs());
			return;
		}
		if (nowMs - current.lastCheckpointMs < this.options.checkpointIntervalMs) {
			return;
		}
		const outcome = await this.write(current, current.endTimeMs);
		if (outcome.kind === 'dropped') {
			this.active = undefined;
			return;
		}
		if (outcome.kind === 'retry') {
			// The checkpoint stays due, so the next tick tries again.
			return;
		}
		if (outcome.kind === 'written') {
			this.logFlushed(current, current.endTimeMs);
		}
		// A skipped checkpoint is degenerate (same second) and has nothing to persist.
		current.lastCheckpointMs = nowMs;
	}

	/** Ends the current session when the window loses focus. */
	async handleWindowBlur(nowMs: number): Promise<void> {
		await this.retryPendingWrites();
		const current = this.active;
		if (!current) {
			return;
		}
		await this.finalize(current, Math.min(nowMs, current.lastActivityMs + this.idleThresholdMs()));
	}

	/** Ends the current session without crediting more than one idle threshold. */
	async flush(nowMs: number): Promise<void> {
		const current = this.active;
		if (current) {
			await this.finalize(current, Math.min(nowMs, current.lastActivityMs + this.idleThresholdMs()));
		}
		await this.retryPendingWrites();
	}

	private start(target: ActivityTarget, atMs: number): void {
		this.active = {
			sessionUuid: this.options.nextUuid(),
			projectKey: target.projectKey,
			projectName: target.projectName,
			language: target.language,
			startTimeMs: atMs,
			endTimeMs: atMs,
			lastActivityMs: atMs,
			lastCheckpointMs: atMs,
		};
		this.options.logger.debug(`Coding session started (language=${target.language}).`);
		this.options.onSessionStarted?.();
	}

	private logFlushed(session: ActiveSession, endTimeMs: number): void {
		const durationSeconds = Math.round((endTimeMs - session.startTimeMs) / 1000);
		this.options.logger.debug(
			`Coding session flushed (duration=${durationSeconds}s, language=${session.language}).`,
		);
	}

	/**
	 * Writes the final row for a session. A dropped or written session ends here; a retryable
	 * failure keeps the session queued so the next tick can persist it again.
	 */
	private async finalize(session: ActiveSession, endTimeMs: number): Promise<void> {
		session.endTimeMs = endTimeMs;
		const outcome = await this.write(session, endTimeMs);
		if (this.active === session) {
			this.active = undefined;
		}
		if (outcome.kind === 'written') {
			this.logFlushed(session, endTimeMs);
		}
		if (outcome.kind === 'retry') {
			this.queuePendingWrite({ session, endTimeMs });
		}
	}

	/** Queues a write, dropping the oldest entry when the bound is reached. */
	private queuePendingWrite(pending: PendingWrite): void {
		if (this.pendingWrites.length >= MAX_PENDING_WRITES) {
			this.pendingWrites.shift();
			this.droppedPendingWrites += 1;
			this.options.logger.warn('Dropped the oldest pending coding session because too many writes were queued.');
		}
		this.pendingWrites.push(pending);
	}

	/**
	 * Retries every queued write once. A failing entry stays queued but does not block the
	 * entries behind it.
	 */
	private async retryPendingWrites(): Promise<void> {
		const pending = [...this.pendingWrites];
		this.pendingWrites.length = 0;
		for (let index = 0; index < pending.length; index += 1) {
			const entry = pending[index];
			const outcome = await this.write(entry.session, entry.endTimeMs);
			if (outcome.kind !== 'retry') {
				continue;
			}
			// Keep the remaining order; a locked database will reject every entry the same way.
			this.queuePendingWrite(entry);
			if (outcome.code === 'DATABASE_LOCKED') {
				for (const rest of pending.slice(index + 1)) {
					this.queuePendingWrite(rest);
				}
				return;
			}
		}
	}

	/**
	 * Persists one row for the session. Permanent failures drop the session; transient failures
	 * keep it so the next tick retries.
	 */
	private async write(session: ActiveSession, endTimeMs: number): Promise<WriteOutcome> {
		if (isDegenerateInterval(session.startTimeMs, endTimeMs)) {
			return { kind: 'skipped' };
		}
		const input: SessionCheckpointInput = {
			sessionUuid: session.sessionUuid,
			projectName: session.projectName,
			language: session.language,
			platform: this.options.platform,
			ideName: this.options.ideName,
			ideVersion: this.options.ideVersion,
			startTimeMs: session.startTimeMs,
			endTimeMs,
		};
		try {
			await this.options.persist(input, this.options.ownerProvider());
			session.lastPersistedEndMs = endTimeMs;
			this.warnedFailures.clear();
			return { kind: 'written' };
		} catch (error) {
			if (!isTransientFailure(error)) {
				this.options.logger.warn(
					'Dropped a coding session after a permanent storage error.',
					errorLogTag(error),
				);
				this.warnedFailures.clear();
				return { kind: 'dropped' };
			}
			// Keyed by error code only, so the set stays bounded by the number of codes.
			const key = errorCode(error);
			if (!this.warnedFailures.has(key)) {
				this.warnedFailures.add(key);
				this.options.logger.warn(
					'Could not persist a coding session; retrying later.',
					errorLogTag(error),
				);
			}
			return { kind: 'retry', code: errorCode(error) };
		}
	}
}
