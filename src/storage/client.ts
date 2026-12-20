import { Worker } from 'worker_threads';
import type { StatsSnapshot, SummaryStats } from '../stats/models';
import { parseStatsSnapshot, parseSummaryStats } from '../stats/view-snapshot';
import { AppError } from '../common/errors';
import type {
	BoundOwnerScope,
	CodingSessionRecord,
	ImportSessionInput,
	NewSessionInput,
	OwnerScope,
	SessionCheckpointInput,
	SyncedMarkRow,
	SyncedSessionInput,
} from './models';
import {
	deserializeError,
	extractResponseId,
	isStorageResponse,
	type StorageMethod,
} from './protocol';

type ClientState = 'new' | 'initializing' | 'ready' | 'disposed';

const SHUTDOWN_TIMEOUT_MS = 1_000;

interface PendingRequest {
	readonly resolve: (value: unknown) => void;
	readonly reject: (reason: unknown) => void;
}

function notInitialized(): AppError {
	return new AppError({ code: 'CONFIG_INVALID', message: 'Storage client is not initialized.' });
}

/** Main-thread facade: every SQLite operation runs in a dedicated worker thread. */
export class StorageClient {
	private readonly workerScript: string;
	private readonly databasePath: string;
	private worker: Worker | undefined;
	private state: ClientState = 'new';
	private initialization: Promise<void> | undefined;
	private nextId = 1;
	private readonly pending = new Map<number, PendingRequest>();

	constructor(workerScript: string, databasePath: string) {
		this.workerScript = workerScript;
		this.databasePath = databasePath;
	}

	initialize(): Promise<void> {
		if (this.state === 'disposed') {
			return Promise.reject(new AppError({ code: 'CONFIG_INVALID', message: 'Storage client is disposed.' }));
		}
		if (this.state === 'ready') {
			return Promise.resolve();
		}
		if (this.initialization) {
			return this.initialization;
		}
		this.state = 'initializing';
		this.initialization = this.performInitialize().finally(() => {
			this.initialization = undefined;
		});
		return this.initialization;
	}

	async dispose(): Promise<void> {
		if (this.state === 'disposed') {
			return;
		}
		this.state = 'disposed';
		const worker = this.worker;
		this.worker = undefined;
		this.rejectPending(new AppError({ code: 'DATABASE_ERROR', message: 'Storage client was disposed.' }));
		if (!worker) {
			return;
		}
		let timer: NodeJS.Timeout | undefined;
		try {
			await Promise.race([
				this.sendRequest(worker, 'dispose', {}).catch(() => undefined),
				new Promise<void>((resolve) => {
					timer = setTimeout(resolve, SHUTDOWN_TIMEOUT_MS);
					timer.unref();
				}),
			]);
		} finally {
			if (timer) {
				clearTimeout(timer);
			}
		}
		try {
			await worker.terminate();
		} catch {
			// Worker already terminated.
		}
	}

	async getOrCreateInstallationId(): Promise<string> {
		return this.request<string>('getOrCreateInstallationId', {});
	}

	async insertSession(input: NewSessionInput, owner: OwnerScope): Promise<CodingSessionRecord> {
		return this.request<CodingSessionRecord>('insertSession', { input, owner });
	}

	async saveSessionCheckpoint(
		input: SessionCheckpointInput,
		owner: OwnerScope,
	): Promise<CodingSessionRecord> {
		return this.request<CodingSessionRecord>('saveSessionCheckpoint', { input, owner });
	}

	async findBySessionUuid(sessionUuid: string): Promise<CodingSessionRecord | null> {
		return this.request<CodingSessionRecord | null>('findBySessionUuid', { sessionUuid });
	}

	async findBySessionUuidForOwner(sessionUuid: string, owner: OwnerScope): Promise<CodingSessionRecord | null> {
		return this.request<CodingSessionRecord | null>('findBySessionUuidForOwner', { sessionUuid, owner });
	}

	async findBySessionUuids(sessionUuids: readonly string[]): Promise<readonly CodingSessionRecord[]> {
		return this.request<readonly CodingSessionRecord[]>('findBySessionUuids', { sessionUuids });
	}

	async listByTimeRange(
		startTime: string,
		endTime: string,
		owner: OwnerScope,
	): Promise<readonly CodingSessionRecord[]> {
		return this.request<readonly CodingSessionRecord[]>('listByTimeRange', { startTime, endTime, owner });
	}

	async listSessionsForExport(
		startTime?: string,
		endTime?: string,
		limit?: number,
	): Promise<readonly CodingSessionRecord[]> {
		return this.request<readonly CodingSessionRecord[]>('listSessionsForExport', { startTime, endTime, limit });
	}

	async computeStatsSnapshot(owner: OwnerScope, nowMs: number): Promise<StatsSnapshot> {
		return this.request<StatsSnapshot>('computeStatsSnapshot', { owner, nowMs });
	}

	/** Bounded summary for the status bar; retries initialization through `initialize()`. */
	async computeStatsSummary(
		owner: OwnerScope,
		nowMs: number,
		projectName?: string,
	): Promise<SummaryStats> {
		const params = projectName === undefined ? { owner, nowMs } : { owner, nowMs, projectName };
		const raw = await this.request<unknown>('computeStatsSummary', params);
		const parsed = parseSummaryStats(raw);
		if (parsed === null) {
			throw new AppError({ code: 'UNKNOWN', message: 'Invalid statistics response.' });
		}
		return parsed;
	}

	/** Complete UI view snapshot (unbounded language/project distributions) for the statistics panel. */
	async computeStatsViewSnapshot(
		owner: OwnerScope,
		nowMs: number,
		projectName?: string,
	): Promise<StatsSnapshot> {
		const params = projectName === undefined ? { owner, nowMs } : { owner, nowMs, projectName };
		const raw = await this.request<unknown>('computeStatsViewSnapshot', params);
		const parsed = parseStatsSnapshot(raw);
		if (parsed === null) {
			throw new AppError({ code: 'UNKNOWN', message: 'Invalid statistics response.' });
		}
		return parsed;
	}

	async listDirty(owner: OwnerScope): Promise<readonly CodingSessionRecord[]> {
		return this.request<readonly CodingSessionRecord[]>('listDirty', { owner });
	}

	async markSynced(sessionUuids: readonly string[], owner: BoundOwnerScope, syncedAt: string): Promise<number> {
		return this.request<number>('markSynced', { sessionUuids, owner, syncedAt });
	}

	async markSyncedIfUnchanged(
		rows: readonly SyncedMarkRow[],
		owner: BoundOwnerScope,
		syncedAt: string,
	): Promise<number> {
		return this.request<number>('markSyncedIfUnchanged', { rows, owner, syncedAt });
	}

	async markDeleted(sessionUuid: string, owner: BoundOwnerScope): Promise<boolean> {
		return this.request<boolean>('markDeleted', { sessionUuid, owner });
	}

	async upsertSyncedSessions(
		records: readonly SyncedSessionInput[],
		ownerUserId: string,
	): Promise<{ readonly applied: number; readonly skipped: number }> {
		return this.request<{ readonly applied: number; readonly skipped: number }>('upsertSyncedSessions', {
			records,
			ownerUserId,
		});
	}

	async importSessions(
		records: readonly ImportSessionInput[],
		owner: OwnerScope,
	): Promise<{ readonly inserted: number; readonly skipped: number }> {
		return this.request<{ readonly inserted: number; readonly skipped: number }>('importSessions', { records, owner });
	}

	async switchAccount(
		previousUserId: string,
		installationId: string,
		deviceId: string,
		syncedAt: string,
	): Promise<{ readonly claimed: number; readonly markedSynced: number; readonly cursorRowsDeleted: number }> {
		return this.request<{ readonly claimed: number; readonly markedSynced: number; readonly cursorRowsDeleted: number }>(
			'switchAccount',
			{ previousUserId, installationId, deviceId, syncedAt },
		);
	}

	async getPullCursor(deviceId: string, userId?: string): Promise<number> {
		const params = userId === undefined ? { deviceId } : { deviceId, userId };
		return this.request<number>('getPullCursor', params);
	}

	async setPullCursor(
		installationId: string,
		deviceId: string,
		changeId: number,
		updatedAt: string,
		overwrite?: boolean,
	): Promise<void> {
		await this.request<null>('setPullCursor', { installationId, deviceId, changeId, updatedAt, overwrite });
	}

	async clearCursor(deviceId: string): Promise<void> {
		await this.request<null>('clearCursor', { deviceId });
	}

	async getLastPushAt(deviceId: string): Promise<string | null> {
		return this.request<string | null>('getLastPushAt', { deviceId });
	}

	async setPushAt(installationId: string, deviceId: string, updatedAt: string): Promise<void> {
		await this.request<null>('setPushAt', { installationId, deviceId, updatedAt });
	}

	async getLastSyncAt(deviceId: string): Promise<string | null> {
		return this.request<string | null>('getLastSyncAt', { deviceId });
	}

	async setLastSyncAt(installationId: string, deviceId: string, updatedAt: string): Promise<void> {
		await this.request<null>('setLastSyncAt', { installationId, deviceId, updatedAt });
	}

	private isDisposed(): boolean {
		return this.state === 'disposed';
	}

	private async performInitialize(): Promise<void> {
		try {
			const worker = this.ensureWorker();
			await this.sendRequest(worker, 'initialize', { databasePath: this.databasePath });
			if (this.isDisposed()) {
				await this.teardownWorker();
				throw new AppError({ code: 'CONFIG_INVALID', message: 'Storage client is disposed.' });
			}
			this.state = 'ready';
		} catch (error) {
			if (!this.isDisposed()) {
				this.state = 'new';
				await this.teardownWorker();
			}
			throw error;
		}
	}

	private request<T>(method: StorageMethod, params: unknown): Promise<T> {
		if (this.state !== 'ready' || !this.worker) {
			return Promise.reject(notInitialized());
		}
		return this.sendRequest(this.worker, method, params) as Promise<T>;
	}

	private ensureWorker(): Worker {
		if (this.worker) {
			return this.worker;
		}
		const worker = new Worker(this.workerScript);
		worker.on('error', (error: Error) => {
			if (this.worker !== worker) {
				return;
			}
			this.worker = undefined;
			if (this.state !== 'disposed') {
				this.state = 'new';
			}
			this.rejectPending(new AppError({ code: 'DATABASE_ERROR', message: 'Storage worker failed.', cause: error }));
		});
		worker.on('exit', (code: number) => {
			if (this.worker !== worker) {
				return;
			}
			this.worker = undefined;
			if (this.state !== 'disposed') {
				this.state = 'new';
			}
			this.rejectPending(new AppError({ code: 'DATABASE_ERROR', message: `Storage worker exited (${code}).` }));
		});
		this.worker = worker;
		return worker;
	}

	private sendRequest(worker: Worker, method: StorageMethod, params: unknown): Promise<unknown> {
		const id = this.nextId++;
		return new Promise<unknown>((resolve, reject) => {
			let settled = false;
			const cleanup = (): void => {
				worker.off('message', onMessage);
				worker.off('error', onError);
				worker.off('exit', onExit);
				this.pending.delete(id);
			};
			const settleReject = (error: AppError): void => {
				if (settled) {
					return;
				}
				settled = true;
				cleanup();
				reject(error);
			};
			const onMessage = (value: unknown): void => {
				if (settled) {
					return;
				}
				const responseId = extractResponseId(value);
				if (responseId !== id) {
					return;
				}
				if (!isStorageResponse(value)) {
					settleReject(new AppError({ code: 'DATABASE_ERROR', message: 'Malformed storage worker response.' }));
					return;
				}
				if (value.ok) {
					settled = true;
					cleanup();
					resolve(value.result);
				} else {
					settled = true;
					cleanup();
					reject(deserializeError(value.error));
				}
			};
			const onError = (error: Error): void => {
				settleReject(new AppError({ code: 'DATABASE_ERROR', message: 'Storage worker failed.', cause: error }));
			};
			const onExit = (code: number): void => {
				settleReject(new AppError({ code: 'DATABASE_ERROR', message: `Storage worker exited (${code}).` }));
			};
			worker.on('message', onMessage);
			worker.once('error', onError);
			worker.once('exit', onExit);
			this.pending.set(id, { resolve, reject });
			try {
				worker.postMessage({ id, method, params });
			} catch (error) {
				settleReject(
					new AppError({ code: 'CONFIG_INVALID', message: 'Storage request could not be sent.', cause: error }),
				);
			}
		});
	}

	private async teardownWorker(): Promise<void> {
		const worker = this.worker;
		this.worker = undefined;
		if (!worker) {
			return;
		}
		this.rejectPending(new AppError({ code: 'DATABASE_ERROR', message: 'Storage worker was torn down.' }));
		try {
			await worker.terminate();
		} catch {
			// Already terminated.
		}
	}

	private rejectPending(error: AppError): void {
		for (const pending of this.pending.values()) {
			pending.reject(error);
		}
		this.pending.clear();
	}
}
