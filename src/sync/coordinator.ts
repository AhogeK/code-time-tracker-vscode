import { AppError, toAppError } from '../common/errors';
import { errorLogTag, type Logger } from '../common/logger';
import type {
	BoundOwnerScope,
	CodingSessionRecord,
	OwnerScope,
	SyncedMarkRow,
} from '../storage/models';
import { formatLocalDateTime } from '../storage/time';
import type { SyncApi } from './api';
import { applyPullChanges, type PullApplyStorage } from './applier';
import { isSyncBindingBusyError } from './binding';
import { SyncHttpError } from './http';
import { toSyncSessionPayload } from './mapper';
import type { PendingReplay } from './state';
import type { SyncChange, SyncPullRequest, SyncPullResponse, SyncSessionPayload } from './types';

export const PUSH_BATCH_SIZE = 500;
export const REPLAY_PROBE_INTERVAL_MS = 60 * 60 * 1000;

export interface SyncRunSettings {
	readonly syncEnabled: boolean;
	readonly syncIntervalMinutes: number;
}

export interface SyncCoordinatorState {
	readonly cursorResetPending: boolean;
	setCursorResetPending(value: boolean): Promise<void>;
	readonly pendingReplay?: PendingReplay;
	setPendingReplay(value: PendingReplay | undefined): Promise<void>;
}

export interface SyncCoordinatorBinding {
	getStatus(): Promise<{ readonly bound: boolean; readonly serverUserId?: string }>;
	withDeviceRecovery<T>(operation: (apiKey: string, api: SyncApi) => Promise<T>): Promise<T>;
	recordFailure(error: AppError): Promise<void>;
	clearFailure(): Promise<void>;
}

export interface SyncCoordinatorStorage extends PullApplyStorage {
	getOrCreateInstallationId(): Promise<string>;
	getPullCursor(deviceId: string, userId?: string): Promise<number>;
	setPullCursor(
		ownerUserId: string,
		deviceId: string,
		changeId: number,
		updatedAt: string,
		overwrite?: boolean,
	): Promise<void>;
	listDirty(owner: OwnerScope): Promise<readonly CodingSessionRecord[]>;
	markSyncedIfUnchanged(rows: readonly SyncedMarkRow[], owner: BoundOwnerScope, syncedAt: string): Promise<number>;
	setPushAt(ownerUserId: string, deviceId: string, updatedAt: string): Promise<void>;
	setLastSyncAt(ownerUserId: string, deviceId: string, updatedAt: string): Promise<void>;
}

export interface SyncCoordinatorDeps {
	readonly getSettings: () => SyncRunSettings;
	readonly getServerUrl: () => string;
	readonly binding: SyncCoordinatorBinding;
	readonly state: SyncCoordinatorState;
	readonly storage: SyncCoordinatorStorage;
	readonly platform: string;
	readonly ideName: string;
	readonly ideVersion?: string;
	readonly now?: () => Date;
	readonly logger?: Pick<Logger, 'debug' | 'info' | 'warn'>;
}

export type SyncSkipReason = 'disabled' | 'unbound' | 'busy' | 'disposed';

export type SyncRunResult =
	| { readonly outcome: 'completed' }
	| { readonly outcome: 'skipped'; readonly reason: SyncSkipReason }
	| { readonly outcome: 'failed'; readonly error: AppError };

export interface SyncCoordinator {
	syncOnce(): Promise<SyncRunResult>;
}

function classifySyncFailure(error: unknown): AppError {
	if (error instanceof SyncHttpError && error.httpStatus === 400) {
		return new AppError({
			code: 'SYNC_REQUEST_REJECTED',
			message: 'The sync server rejected the sync request.',
			hint: 'Update the extension if this persists.',
			...(error.traceId === undefined ? {} : { traceId: error.traceId }),
		});
	}
	return toAppError(error);
}

/** Main sync loop: pull-all → push in 500-row batches → converging pull, with one attempt at a time. */
export function createSyncCoordinator(deps: SyncCoordinatorDeps): SyncCoordinator {
	const now = deps.now ?? (() => new Date());
	let inFlight = false;
	const replayBlockedUntil = new Map<string, number>();

	const localNow = (): string => formatLocalDateTime(now());
	const serverUrlKey = (): string => deps.getServerUrl().trim();

	const isReplaySuspended = (key: string): boolean => {
		const until = replayBlockedUntil.get(key);
		return until !== undefined && now().getTime() < until;
	};

	const readScopedMarker = async (ownerUserId: string, deviceId: string): Promise<PendingReplay | undefined> => {
		const marker = deps.state.pendingReplay;
		if (marker === undefined) {
			return undefined;
		}
		if (marker.userId !== ownerUserId || marker.deviceId !== deviceId) {
			await deps.state.setPendingReplay(undefined);
			return undefined;
		}
		return marker;
	};

	const recordFailureSafely = async (error: AppError): Promise<void> => {
		try {
			await deps.binding.recordFailure(error);
		} catch {
			deps.logger?.warn('Sync failure could not be recorded.', error.code);
		}
	};

	const clearFailureSafely = async (): Promise<void> => {
		try {
			await deps.binding.clearFailure();
		} catch {
			deps.logger?.warn('Sync failure state could not be cleared.');
		}
	};

	const pullWithReplayFallback = async (
		apiKey: string,
		api: SyncApi,
		deviceId: string,
		position: number,
	): Promise<SyncPullResponse> => {
		const request: SyncPullRequest = {
			deviceId,
			lastPulledChangeId: position,
			replayFromChangeId: position,
		};
		try {
			return await api.pull(apiKey, request);
		} catch (error: unknown) {
			if (!(error instanceof SyncHttpError) || error.httpStatus !== 400) {
				throw error;
			}
			const response = await api.pull(apiKey, { deviceId, lastPulledChangeId: position });
			replayBlockedUntil.set(serverUrlKey(), now().getTime() + REPLAY_PROBE_INTERVAL_MS);
			deps.logger?.info('Sync replay is unsupported by this server; replay suspended for 60 minutes.');
			return response;
		}
	};

	const runRound = async (apiKey: string, api: SyncApi, ownerUserId: string): Promise<void> => {
		deps.logger?.debug('Sync round started.');
		const deviceId = await deps.storage.getOrCreateInstallationId();
		const resetPending = deps.state.cursorResetPending;
		let cursor = resetPending ? 0 : await deps.storage.getPullCursor(deviceId, ownerUserId);
		let overwritePending = resetPending;
		await readScopedMarker(ownerUserId, deviceId);

		const pullPass = async (suppressMarkerReplay: boolean): Promise<void> => {
			const markerAtStart = await readScopedMarker(ownerUserId, deviceId);
			const replaySuspendedAtStart = isReplaySuspended(serverUrlKey());
			const honorMarker = !suppressMarkerReplay && !replaySuspendedAtStart;
			let passMarkerFrom = markerAtStart?.fromChangeId;
			let sawDirtySkip = false;
			let position =
				honorMarker && markerAtStart !== undefined ? markerAtStart.fromChangeId : cursor;

			for (;;) {
				const response = isReplaySuspended(serverUrlKey())
					? await api.pull(apiKey, { deviceId, lastPulledChangeId: position })
					: await pullWithReplayFallback(apiKey, api, deviceId, position);

				if (response.hasMore && response.nextCursor <= position) {
					throw new AppError({
						code: 'SYNC_SERVER',
						message: 'The sync server returned a non-advancing cursor.',
					});
				}

				const sorted: readonly SyncChange[] = [...response.changes].sort(
					(left, right) => left.changeId - right.changeId,
				);
				const applied = await applyPullChanges(deps.storage, sorted, {
					ownerUserId,
					platform: deps.platform,
					ideName: deps.ideName,
					...(deps.ideVersion === undefined ? {} : { ideVersion: deps.ideVersion }),
					now,
				});

				if (applied.dirtySkippedChangeIds.length > 0) {
					let minSkipped = applied.dirtySkippedChangeIds[0];
					for (const changeId of applied.dirtySkippedChangeIds) {
						if (changeId < minSkipped) {
							minSkipped = changeId;
						}
					}
					// Server replay is an exclusive lower bound (changeId > replayFromChangeId),
					// so the marker stores the position just before the skipped change.
					const skippedPosition = Math.max(0, minSkipped - 1);
					const nextFrom =
						passMarkerFrom === undefined
							? skippedPosition
							: Math.min(passMarkerFrom, skippedPosition);
					await deps.state.setPendingReplay({
						userId: ownerUserId,
						deviceId,
						fromChangeId: nextFrom,
					});
					passMarkerFrom = nextFrom;
					sawDirtySkip = true;
				}

				await deps.storage.setPullCursor(
					ownerUserId,
					deviceId,
					response.nextCursor,
					localNow(),
					overwritePending,
				);
				if (overwritePending) {
					overwritePending = false;
					await deps.state.setCursorResetPending(false);
				}
				cursor = Math.max(cursor, response.nextCursor);
				position = response.nextCursor;
				deps.logger?.debug(
					`Pull page applied (changes=${sorted.length}, applied=${applied.applied}, skipped=${applied.skipped}, cursor=${response.nextCursor}).`,
				);
				if (!response.hasMore) {
					break;
				}
			}

			if (markerAtStart !== undefined && !sawDirtySkip && !isReplaySuspended(serverUrlKey())) {
				await deps.state.setPendingReplay(undefined);
			}
		};

		await pullPass(resetPending);

		const owner: BoundOwnerScope = { kind: 'bound', userId: ownerUserId };
		const dirty = await deps.storage.listDirty(owner);
		for (let offset = 0; offset < dirty.length; offset += PUSH_BATCH_SIZE) {
			const chunk = dirty.slice(offset, offset + PUSH_BATCH_SIZE);
			const items: Array<{ readonly record: CodingSessionRecord; readonly payload: SyncSessionPayload }> = [];
			let skippedCount = 0;
			for (const record of chunk) {
				const payload = toSyncSessionPayload(record);
				if (payload === undefined) {
					skippedCount += 1;
					continue;
				}
				items.push({ record, payload });
			}
			if (skippedCount > 0) {
				deps.logger?.warn('Skipped malformed local sessions during sync push.', String(skippedCount));
			}
			if (items.length === 0) {
				continue;
			}
			await api.push(apiKey, { deviceId, sessions: items.map((item) => item.payload) });
			deps.logger?.debug(`Push batch sent (sessions=${items.length}).`);
			const rows: SyncedMarkRow[] = items.map(({ record }) => ({
				sessionUuid: record.sessionUuid,
				syncVersion: record.syncVersion,
				lastModified: record.lastModified,
			}));
			const pushedAt = localNow();
			const marked = await deps.storage.markSyncedIfUnchanged(rows, owner, pushedAt);
			await deps.storage.setPushAt(ownerUserId, deviceId, pushedAt);
			deps.logger?.debug(`Push batch completed (sessions=${items.length}, marked=${marked}).`);
		}

		await pullPass(false);
		await deps.storage.setLastSyncAt(ownerUserId, deviceId, localNow());
	};

	const syncOnce = async (): Promise<SyncRunResult> => {
		if (inFlight) {
			return { outcome: 'skipped', reason: 'busy' };
		}
		inFlight = true;
		try {
			if (!deps.getSettings().syncEnabled) {
				return { outcome: 'skipped', reason: 'disabled' };
			}
			let entered = false;
			try {
				const status = await deps.binding.getStatus();
				if (!status.bound) {
					return { outcome: 'skipped', reason: 'unbound' };
				}
				const ownerUserId = status.serverUserId;
				if (ownerUserId === undefined) {
					throw new AppError({
						code: 'SYNC_NOT_CONFIGURED',
						message: 'Cloud sync is not configured.',
					});
				}
				await deps.binding.withDeviceRecovery(async (apiKey, api) => {
					entered = true;
					await runRound(apiKey, api, ownerUserId);
				});
			} catch (error: unknown) {
				if (!entered && isSyncBindingBusyError(error)) {
					return { outcome: 'skipped', reason: 'busy' };
				}
				const appError = classifySyncFailure(error);
				await recordFailureSafely(appError);
				deps.logger?.warn('Sync failed.', errorLogTag(appError));
				return { outcome: 'failed', error: appError };
			}
			await clearFailureSafely();
			deps.logger?.info('Sync round completed.');
			return { outcome: 'completed' };
		} finally {
			inFlight = false;
		}
	};

	return { syncOnce };
}
