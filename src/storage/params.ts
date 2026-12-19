import { isAbsolute } from 'path';
import { AppError } from '../common/errors';
import { MAX_PROJECT_NAME_LENGTH } from '../common/project-name';
import {
	MAX_EXPORT_QUERY_LIMIT,
	type BoundOwnerScope,
	type ImportSessionInput,
	type NewSessionInput,
	type OwnerScope,
	type SessionCheckpointInput,
	type SyncedMarkRow,
	type SyncedSessionInput,
} from './models';
import { isSupportedWallClockMs } from '../stats/time-range';
import { isValidSessionInterval, normalizeLocalDateTime } from './time';

const FORBIDDEN_KEYS: readonly string[] = ['__proto__', 'constructor', 'prototype'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_BATCH_SIZE = 1000;

function invalid(field: string): AppError {
	return new AppError({ code: 'CONFIG_INVALID', message: `Invalid storage parameter: ${field}.` });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function parseRecord(value: unknown, allowedKeys: readonly string[], label: string): Record<string, unknown> {
	if (!isPlainRecord(value)) {
		throw invalid(label);
	}
	for (const key of Object.keys(value)) {
		if (FORBIDDEN_KEYS.includes(key) || !allowedKeys.includes(key)) {
			throw invalid(`${label}.${key}`);
		}
	}
	return value;
}

function parseString(value: unknown, label: string, maxLength = 255): string {
	if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) {
		throw invalid(label);
	}
	return value;
}

function parseOptionalString(value: unknown, label: string, maxLength = 255): string | undefined {
	return value === undefined ? undefined : parseString(value, label, maxLength);
}

function parseBoundedString(value: unknown, label: string, maxLength: number, allowEmpty: boolean): string {
	if (typeof value !== 'string' || value.length > maxLength || (!allowEmpty && value.trim().length === 0)) {
		throw invalid(label);
	}
	return value;
}

function parseUuid(value: unknown, label: string): string {
	const text = parseString(value, label, 64);
	if (!UUID_PATTERN.test(text)) {
		throw invalid(label);
	}
	return text;
}

function parseTimestamp(value: unknown, label: string): string {
	const text = parseString(value, label, 64);
	if (normalizeLocalDateTime(text) === null) {
		throw invalid(label);
	}
	return text;
}

function parseNonNegativeInteger(value: unknown, label: string): number {
	if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
		throw invalid(label);
	}
	return value;
}

function parseBoolean(value: unknown, label: string): boolean {
	if (typeof value !== 'boolean') {
		throw invalid(label);
	}
	return value;
}

function parseOwnerScope(value: unknown): OwnerScope {
	const record = parseRecord(value, ['kind', 'userId'], 'owner');
	if (record.kind === 'bound') {
		return { kind: 'bound', userId: parseString(record.userId, 'owner.userId', 255) };
	}
	if (record.kind === 'unbound') {
		if ('userId' in record) {
			throw invalid('owner.userId');
		}
		return { kind: 'unbound' };
	}
	throw invalid('owner.kind');
}

function parseBoundOwnerScope(value: unknown): BoundOwnerScope {
	const owner = parseOwnerScope(value);
	if (owner.kind !== 'bound') {
		throw invalid('owner');
	}
	return owner;
}

function parseUuidArray(value: unknown, label: string): readonly string[] {
	if (!Array.isArray(value) || value.length > MAX_BATCH_SIZE) {
		throw invalid(label);
	}
	return value.map((entry, index) => parseUuid(entry, `${label}[${index}]`));
}

function parseRecordArray(value: unknown, label: string): readonly Record<string, unknown>[] {
	if (!Array.isArray(value) || value.length > MAX_BATCH_SIZE) {
		throw invalid(label);
	}
	return value.map((entry, index) => {
		if (!isPlainRecord(entry)) {
			throw invalid(`${label}[${index}]`);
		}
		return entry;
	});
}

export function parseInitializeParams(value: unknown): { readonly databasePath: string } {
	const record = parseRecord(value, ['databasePath'], 'initialize');
	const databasePath = parseString(record.databasePath, 'databasePath', 4096);
	if (!isAbsolute(databasePath)) {
		throw invalid('databasePath');
	}
	return { databasePath };
}

export function parseEmptyParams(value: unknown): void {
	parseRecord(value, [], 'params');
}

export function parseInsertSessionParams(value: unknown): {
	readonly input: NewSessionInput;
	readonly owner: OwnerScope;
} {
	const record = parseRecord(value, ['input', 'owner'], 'insertSession');
	const inputRecord = parseRecord(
		record.input,
		['projectName', 'language', 'platform', 'ideName', 'ideVersion', 'startTime', 'endTime'],
		'insertSession.input',
	);
	const projectName = parseString(inputRecord.projectName, 'projectName', MAX_PROJECT_NAME_LENGTH);
	const language = parseString(inputRecord.language, 'language', 50);
	const platform = parseString(inputRecord.platform, 'platform', 50);
	const ideName = parseString(inputRecord.ideName, 'ideName', 100);
	const ideVersion = parseOptionalString(inputRecord.ideVersion, 'ideVersion', 50);
	const startTime = parseTimestamp(inputRecord.startTime, 'startTime');
	const endTime = parseTimestamp(inputRecord.endTime, 'endTime');
	if (!isValidSessionInterval(startTime, endTime)) {
		throw new AppError({ code: 'DATABASE_ERROR', message: 'end time must be after start time.' });
	}
	return {
		input: { projectName, language, platform, ideName, ideVersion, startTime, endTime },
		owner: parseOwnerScope(record.owner),
	};
}

export function parseSaveSessionCheckpointParams(value: unknown): {
	readonly input: SessionCheckpointInput;
	readonly owner: OwnerScope;
} {
	const record = parseRecord(value, ['input', 'owner'], 'saveSessionCheckpoint');
	const inputRecord = parseRecord(
		record.input,
		['sessionUuid', 'projectName', 'language', 'platform', 'ideName', 'ideVersion', 'startTimeMs', 'endTimeMs'],
		'saveSessionCheckpoint.input',
	);
	return {
		input: {
			sessionUuid: parseUuid(inputRecord.sessionUuid, 'sessionUuid'),
			projectName: parseString(inputRecord.projectName, 'projectName', MAX_PROJECT_NAME_LENGTH),
			language: parseString(inputRecord.language, 'language', 50),
			platform: parseString(inputRecord.platform, 'platform', 50),
			ideName: parseString(inputRecord.ideName, 'ideName', 100),
			ideVersion: parseOptionalString(inputRecord.ideVersion, 'ideVersion', 50),
			startTimeMs: parseNonNegativeInteger(inputRecord.startTimeMs, 'startTimeMs'),
			endTimeMs: parseNonNegativeInteger(inputRecord.endTimeMs, 'endTimeMs'),
		},
		owner: parseOwnerScope(record.owner),
	};
}

export function parseComputeStatsSnapshotParams(value: unknown): {
	readonly owner: OwnerScope;
	readonly nowMs: number;
} {
	const record = parseRecord(value, ['owner', 'nowMs'], 'computeStatsSnapshot');
	const nowMs = parseNonNegativeInteger(record.nowMs, 'nowMs');
	if (!isSupportedWallClockMs(nowMs)) {
		throw invalid('nowMs');
	}
	return { owner: parseOwnerScope(record.owner), nowMs };
}

export interface ProjectFilteredStatsParams {
	readonly owner: OwnerScope;
	readonly nowMs: number;
	readonly projectName?: string;
}

const PROJECT_NAME_CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function parseProjectNameFilter(value: unknown): string | undefined {
	if (value === undefined) {
		return undefined;
	}
	if (
		typeof value !== 'string' ||
		value.length === 0 ||
		value.length > MAX_PROJECT_NAME_LENGTH ||
		value.trim().length === 0 ||
		PROJECT_NAME_CONTROL_CHARS.test(value)
	) {
		throw invalid('projectName');
	}
	return value;
}

/**
 * Parameters for the UI-facing filtered stats RPCs (`computeStatsSummary` and
 * `computeStatsViewSnapshot`): `{owner, nowMs, projectName?}`. The project name is matched
 * exactly against stored `project_name` values and is never concatenated into SQL.
 */
export function parseComputeStatsViewParams(value: unknown): ProjectFilteredStatsParams {
	const record = parseRecord(value, ['owner', 'nowMs', 'projectName'], 'computeStatsView');
	const nowMs = parseNonNegativeInteger(record.nowMs, 'nowMs');
	if (!isSupportedWallClockMs(nowMs)) {
		throw invalid('nowMs');
	}
	const owner = parseOwnerScope(record.owner);
	const projectName = parseProjectNameFilter(record.projectName);
	return projectName === undefined ? { owner, nowMs } : { owner, nowMs, projectName };
}

export function parseFindBySessionUuidParams(value: unknown): { readonly sessionUuid: string } {
	const record = parseRecord(value, ['sessionUuid'], 'findBySessionUuid');
	return { sessionUuid: parseUuid(record.sessionUuid, 'sessionUuid') };
}

export function parseFindBySessionUuidForOwnerParams(value: unknown): {
	readonly sessionUuid: string;
	readonly owner: OwnerScope;
} {
	const record = parseRecord(value, ['sessionUuid', 'owner'], 'findBySessionUuidForOwner');
	return {
		sessionUuid: parseUuid(record.sessionUuid, 'sessionUuid'),
		owner: parseOwnerScope(record.owner),
	};
}

export function parseFindBySessionUuidsParams(value: unknown): { readonly sessionUuids: readonly string[] } {
	const record = parseRecord(value, ['sessionUuids'], 'findBySessionUuids');
	return { sessionUuids: parseUuidArray(record.sessionUuids, 'sessionUuids') };
}

export function parseListByTimeRangeParams(value: unknown): {
	readonly startTime: string;
	readonly endTime: string;
	readonly owner: OwnerScope;
} {
	const record = parseRecord(value, ['startTime', 'endTime', 'owner'], 'listByTimeRange');
	return {
		startTime: parseTimestamp(record.startTime, 'startTime'),
		endTime: parseTimestamp(record.endTime, 'endTime'),
		owner: parseOwnerScope(record.owner),
	};
}

export function parseListSessionsForExportParams(value: unknown): {
	readonly startTime?: string;
	readonly endTime?: string;
	readonly limit?: number;
} {
	const record = parseRecord(value, ['startTime', 'endTime', 'limit'], 'listSessionsForExport');
	const startTime = record.startTime === undefined ? undefined : parseTimestamp(record.startTime, 'startTime');
	const endTime = record.endTime === undefined ? undefined : parseTimestamp(record.endTime, 'endTime');
	let limit: number | undefined;
	if (record.limit !== undefined) {
		if (
			typeof record.limit !== 'number' ||
			!Number.isInteger(record.limit) ||
			record.limit < 1 ||
			record.limit > MAX_EXPORT_QUERY_LIMIT
		) {
			throw invalid('limit');
		}
		limit = record.limit;
	}
	return { startTime, endTime, limit };
}

export function parseListDirtyParams(value: unknown): { readonly owner: OwnerScope } {
	const record = parseRecord(value, ['owner'], 'listDirty');
	return { owner: parseOwnerScope(record.owner) };
}

export function parseMarkSyncedParams(value: unknown): {
	readonly sessionUuids: readonly string[];
	readonly owner: BoundOwnerScope;
	readonly syncedAt: string;
} {
	const record = parseRecord(value, ['sessionUuids', 'owner', 'syncedAt'], 'markSynced');
	return {
		sessionUuids: parseUuidArray(record.sessionUuids, 'sessionUuids'),
		owner: parseBoundOwnerScope(record.owner),
		syncedAt: parseTimestamp(record.syncedAt, 'syncedAt'),
	};
}

export function parseMarkSyncedIfUnchangedParams(value: unknown): {
	readonly rows: readonly SyncedMarkRow[];
	readonly owner: BoundOwnerScope;
	readonly syncedAt: string;
} {
	const record = parseRecord(value, ['rows', 'owner', 'syncedAt'], 'markSyncedIfUnchanged');
	return {
		rows: parseRecordArray(record.rows, 'rows').map((entry, index) => {
			const row = parseRecord(entry, ['sessionUuid', 'syncVersion', 'lastModified'], `rows[${index}]`);
			return {
				sessionUuid: parseUuid(row.sessionUuid, `rows[${index}].sessionUuid`),
				syncVersion: parseNonNegativeInteger(row.syncVersion, `rows[${index}].syncVersion`),
				lastModified: parseTimestamp(row.lastModified, `rows[${index}].lastModified`),
			};
		}),
		owner: parseBoundOwnerScope(record.owner),
		syncedAt: parseTimestamp(record.syncedAt, 'syncedAt'),
	};
}

export function parseMarkDeletedParams(value: unknown): {
	readonly sessionUuid: string;
	readonly owner: BoundOwnerScope;
} {
	const record = parseRecord(value, ['sessionUuid', 'owner'], 'markDeleted');
	return { sessionUuid: parseUuid(record.sessionUuid, 'sessionUuid'), owner: parseBoundOwnerScope(record.owner) };
}

function parseSyncedRecord(value: unknown, label: string): SyncedSessionInput {
	const record = parseRecord(
		value,
		[
			'sessionUuid',
			'projectName',
			'language',
			'platform',
			'ideName',
			'ideVersion',
			'startTime',
			'endTime',
			'lastModified',
			'syncedAt',
			'syncVersion',
		],
		label,
	);
	return {
		sessionUuid: parseUuid(record.sessionUuid, `${label}.sessionUuid`),
		projectName: parseBoundedString(
			record.projectName,
			`${label}.projectName`,
			MAX_PROJECT_NAME_LENGTH,
			true,
		),
		language: parseBoundedString(record.language, `${label}.language`, 50, true),
		platform: parseBoundedString(record.platform, `${label}.platform`, 50, true),
		ideName: parseBoundedString(record.ideName, `${label}.ideName`, 100, true),
		ideVersion:
			record.ideVersion === undefined
				? undefined
				: parseBoundedString(record.ideVersion, `${label}.ideVersion`, 50, true),
		startTime: parseTimestamp(record.startTime, `${label}.startTime`),
		endTime: parseTimestamp(record.endTime, `${label}.endTime`),
		lastModified: parseTimestamp(record.lastModified, `${label}.lastModified`),
		syncedAt: parseTimestamp(record.syncedAt, `${label}.syncedAt`),
		syncVersion: parseNonNegativeInteger(record.syncVersion, `${label}.syncVersion`),
	};
}

export function parseUpsertSyncedSessionsParams(value: unknown): {
	readonly records: readonly SyncedSessionInput[];
	readonly ownerUserId: string;
} {
	const record = parseRecord(value, ['records', 'ownerUserId'], 'upsertSyncedSessions');
	return {
		records: parseRecordArray(record.records, 'records').map((entry, index) =>
			parseSyncedRecord(entry, `records[${index}]`),
		),
		ownerUserId: parseString(record.ownerUserId, 'ownerUserId', 255),
	};
}

function parseImportRecord(value: unknown, label: string): ImportSessionInput {
	const record = parseRecord(
		value,
		[
			'sessionUuid',
			'userId',
			'projectName',
			'language',
			'platform',
			'ideName',
			'ideVersion',
			'startTime',
			'endTime',
			'lastModified',
		],
		label,
	);
	const startTime = parseTimestamp(record.startTime, `${label}.startTime`);
	const endTime = parseTimestamp(record.endTime, `${label}.endTime`);
	if (!isValidSessionInterval(startTime, endTime)) {
		throw new AppError({ code: 'DATABASE_ERROR', message: 'end time must be after start time.' });
	}
	return {
		sessionUuid: parseUuid(record.sessionUuid, `${label}.sessionUuid`),
		userId: parseString(record.userId, `${label}.userId`, 255),
		projectName: parseBoundedString(
			record.projectName,
			`${label}.projectName`,
			MAX_PROJECT_NAME_LENGTH,
			true,
		),
		language: parseBoundedString(record.language, `${label}.language`, 50, true),
		platform: parseBoundedString(record.platform, `${label}.platform`, 50, true),
		ideName: parseBoundedString(record.ideName, `${label}.ideName`, 100, true),
		ideVersion:
			record.ideVersion === undefined
				? undefined
				: parseBoundedString(record.ideVersion, `${label}.ideVersion`, 50, true),
		startTime,
		endTime,
		lastModified: parseTimestamp(record.lastModified, `${label}.lastModified`),
	};
}

export function parseImportSessionsParams(value: unknown): {
	readonly records: readonly ImportSessionInput[];
	readonly owner: OwnerScope;
} {
	const record = parseRecord(value, ['records', 'owner'], 'importSessions');
	return {
		records: parseRecordArray(record.records, 'records').map((entry, index) =>
			parseImportRecord(entry, `records[${index}]`),
		),
		owner: parseOwnerScope(record.owner),
	};
}

export function parseSwitchAccountParams(value: unknown): {
	readonly previousUserId: string;
	readonly installationId: string;
	readonly deviceId: string;
	readonly syncedAt: string;
} {
	const record = parseRecord(value, ['previousUserId', 'installationId', 'deviceId', 'syncedAt'], 'switchAccount');
	return {
		previousUserId: parseString(record.previousUserId, 'previousUserId', 255),
		installationId: parseUuid(record.installationId, 'installationId'),
		deviceId: parseUuid(record.deviceId, 'deviceId'),
		syncedAt: parseTimestamp(record.syncedAt, 'syncedAt'),
	};
}

export function parseDeviceParams(value: unknown, method: string): { readonly deviceId: string } {
	const record = parseRecord(value, ['deviceId'], method);
	return { deviceId: parseUuid(record.deviceId, 'deviceId') };
}

export function parseGetPullCursorParams(value: unknown): {
	readonly deviceId: string;
	readonly userId?: string;
} {
	const record = parseRecord(value, ['deviceId', 'userId'], 'getPullCursor');
	const deviceId = parseUuid(record.deviceId, 'deviceId');
	if (record.userId === undefined) {
		return { deviceId };
	}
	return { deviceId, userId: parseUuid(record.userId, 'userId') };
}

export function parseSetPullCursorParams(value: unknown): {
	readonly installationId: string;
	readonly deviceId: string;
	readonly changeId: number;
	readonly updatedAt: string;
	readonly overwrite?: boolean;
} {
	const record = parseRecord(value, ['installationId', 'deviceId', 'changeId', 'updatedAt', 'overwrite'], 'setPullCursor');
	return {
		installationId: parseUuid(record.installationId, 'installationId'),
		deviceId: parseUuid(record.deviceId, 'deviceId'),
		changeId: parseNonNegativeInteger(record.changeId, 'changeId'),
		updatedAt: parseTimestamp(record.updatedAt, 'updatedAt'),
		overwrite: record.overwrite === undefined ? undefined : parseBoolean(record.overwrite, 'overwrite'),
	};
}

export function parseCursorTimestampParams(value: unknown, method: string): {
	readonly installationId: string;
	readonly deviceId: string;
	readonly at: string;
} {
	const record = parseRecord(value, ['installationId', 'deviceId', 'updatedAt'], method);
	return {
		installationId: parseUuid(record.installationId, 'installationId'),
		deviceId: parseUuid(record.deviceId, 'deviceId'),
		at: parseTimestamp(record.updatedAt, 'updatedAt'),
	};
}
