import { DatabaseSync } from 'node:sqlite';
import { parentPort } from 'worker_threads';
import { AppError } from '../common/errors';
import {
	parseComputeStatsSnapshotParams,
	parseComputeStatsViewParams,
	parseCursorTimestampParams,
	parseDeviceParams,
	parseEmptyParams,
	parseFindBySessionUuidForOwnerParams,
	parseFindBySessionUuidParams,
	parseFindBySessionUuidsParams,
	parseGetPullCursorParams,
	parseImportSessionsParams,
	parseInitializeParams,
	parseInsertSessionParams,
	parseListByTimeRangeParams,
	parseListDirtyParams,
	parseListSessionsForExportParams,
	parseMarkDeletedParams,
	parseMarkSyncedIfUnchangedParams,
	parseMarkSyncedParams,
	parseSaveSessionCheckpointParams,
	parseSetPullCursorParams,
	parseSwitchAccountParams,
	parseUpsertSyncedSessionsParams,
} from './params';
import {
	parseStorageRequest,
	serializeError,
	type StorageRequest,
	type StorageResponse,
} from './protocol';
import { computeStatsSnapshot, computeSummary, parseSessionFacts } from '../stats/statistics';
import { toViewSnapshot } from '../stats/view-snapshot';
import { openCompatibleDatabase } from './database';
import {
	clearCursor,
	listSessionFactsForStats,
	findBySessionUuid,
	findBySessionUuidForOwner,
	findBySessionUuids,
	getLastPushAt,
	getLastSyncAt,
	getOrCreateInstallationId,
	getPullCursor,
	importSessions,
	insertSession,
	listByTimeRange,
	listDirty,
	listSessionsForExport,
	markDeleted,
	markSynced,
	markSyncedIfUnchanged,
	saveSessionCheckpoint,
	setLastSyncAt,
	setPullCursor,
	setPushAt,
	switchAccount,
	upsertSyncedSessions,
} from './repositories';

let database: DatabaseSync | undefined;

function requireDatabase(): DatabaseSync {
	if (!database || !database.isOpen) {
		throw new AppError({ code: 'CONFIG_INVALID', message: 'Storage worker is not initialized.' });
	}
	return database;
}

function dispatch(request: StorageRequest): unknown {
	const params = request.params;
	switch (request.method) {
		case 'initialize': {
			if (database?.isOpen) {
				throw new AppError({ code: 'CONFIG_INVALID', message: 'Storage worker is already initialized.' });
			}
			const parsed = parseInitializeParams(params);
			database = openCompatibleDatabase(parsed.databasePath);
			return null;
		}
		case 'dispose': {
			parseEmptyParams(params);
			try {
				database?.close();
			} catch {
				// A rollback failure may already have closed the connection.
			}
			database = undefined;
			return null;
		}
		case 'getOrCreateInstallationId': {
			parseEmptyParams(params);
			return getOrCreateInstallationId(requireDatabase());
		}
		case 'insertSession': {
			const parsed = parseInsertSessionParams(params);
			return insertSession(requireDatabase(), parsed.input, parsed.owner);
		}
		case 'saveSessionCheckpoint': {
			const parsed = parseSaveSessionCheckpointParams(params);
			return saveSessionCheckpoint(requireDatabase(), parsed.input, parsed.owner);
		}
		case 'findBySessionUuid': {
			const parsed = parseFindBySessionUuidParams(params);
			return findBySessionUuid(requireDatabase(), parsed.sessionUuid);
		}
		case 'findBySessionUuidForOwner': {
			const parsed = parseFindBySessionUuidForOwnerParams(params);
			return findBySessionUuidForOwner(requireDatabase(), parsed.sessionUuid, parsed.owner);
		}
		case 'findBySessionUuids': {
			const parsed = parseFindBySessionUuidsParams(params);
			return findBySessionUuids(requireDatabase(), parsed.sessionUuids);
		}
		case 'listByTimeRange': {
			const parsed = parseListByTimeRangeParams(params);
			return listByTimeRange(requireDatabase(), parsed.startTime, parsed.endTime, parsed.owner);
		}
		case 'listSessionsForExport': {
			const parsed = parseListSessionsForExportParams(params);
			return listSessionsForExport(requireDatabase(), parsed.startTime, parsed.endTime, parsed.limit);
		}
		case 'computeStatsSnapshot': {
			const parsed = parseComputeStatsSnapshotParams(params);
			return computeStatsSnapshot(listSessionFactsForStats(requireDatabase(), parsed.owner), parsed.nowMs);
		}
		case 'computeStatsSummary': {
			const parsed = parseComputeStatsViewParams(params);
			const rows = listSessionFactsForStats(requireDatabase(), parsed.owner, parsed.projectName);
			return computeSummary(parseSessionFacts(rows, parsed.nowMs), parsed.nowMs);
		}
		case 'computeStatsViewSnapshot': {
			const parsed = parseComputeStatsViewParams(params);
			const rows = listSessionFactsForStats(requireDatabase(), parsed.owner, parsed.projectName);
			return toViewSnapshot(computeStatsSnapshot(rows, parsed.nowMs));
		}
		case 'listDirty': {
			const parsed = parseListDirtyParams(params);
			return listDirty(requireDatabase(), parsed.owner);
		}
		case 'markSynced': {
			const parsed = parseMarkSyncedParams(params);
			return markSynced(requireDatabase(), parsed.sessionUuids, parsed.owner, parsed.syncedAt);
		}
		case 'markSyncedIfUnchanged': {
			const parsed = parseMarkSyncedIfUnchangedParams(params);
			return markSyncedIfUnchanged(requireDatabase(), parsed.rows, parsed.owner, parsed.syncedAt);
		}
		case 'markDeleted': {
			const parsed = parseMarkDeletedParams(params);
			return markDeleted(requireDatabase(), parsed.sessionUuid, parsed.owner);
		}
		case 'upsertSyncedSessions': {
			const parsed = parseUpsertSyncedSessionsParams(params);
			return upsertSyncedSessions(requireDatabase(), parsed.records, parsed.ownerUserId);
		}
		case 'importSessions': {
			const parsed = parseImportSessionsParams(params);
			return importSessions(requireDatabase(), parsed.records, parsed.owner);
		}
		case 'switchAccount': {
			const parsed = parseSwitchAccountParams(params);
			return switchAccount(
				requireDatabase(),
				parsed.previousUserId,
				parsed.installationId,
				parsed.deviceId,
				parsed.syncedAt,
			);
		}
		case 'getPullCursor': {
			const parsed = parseGetPullCursorParams(params);
			return getPullCursor(requireDatabase(), parsed.deviceId, parsed.userId);
		}
		case 'setPullCursor': {
			const parsed = parseSetPullCursorParams(params);
			setPullCursor(
				requireDatabase(),
				parsed.installationId,
				parsed.deviceId,
				parsed.changeId,
				parsed.updatedAt,
				parsed.overwrite,
			);
			return null;
		}
		case 'clearCursor': {
			const parsed = parseDeviceParams(params, request.method);
			clearCursor(requireDatabase(), parsed.deviceId);
			return null;
		}
		case 'getLastPushAt': {
			const parsed = parseDeviceParams(params, request.method);
			return getLastPushAt(requireDatabase(), parsed.deviceId);
		}
		case 'setPushAt': {
			const parsed = parseCursorTimestampParams(params, request.method);
			setPushAt(requireDatabase(), parsed.installationId, parsed.deviceId, parsed.at);
			return null;
		}
		case 'getLastSyncAt': {
			const parsed = parseDeviceParams(params, request.method);
			return getLastSyncAt(requireDatabase(), parsed.deviceId);
		}
		case 'setLastSyncAt': {
			const parsed = parseCursorTimestampParams(params, request.method);
			setLastSyncAt(requireDatabase(), parsed.installationId, parsed.deviceId, parsed.at);
			return null;
		}
	}
	const exhaustive: never = request.method;
	throw new AppError({ code: 'CONFIG_INVALID', message: `Unsupported storage method: ${String(exhaustive)}.` });
}

function handleMessage(value: unknown): void {
	const request = parseStorageRequest(value);
	if (!request) {
		return;
	}
	const respond = (response: StorageResponse): void => {
		parentPort?.postMessage(response);
	};
	try {
		const result = dispatch(request);
		respond({ id: request.id, ok: true, result });
	} catch (error) {
		respond({ id: request.id, ok: false, error: serializeError(error) });
	}
}

parentPort?.on('message', handleMessage);
