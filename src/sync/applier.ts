import type { BoundOwnerScope, CodingSessionRecord, SyncedSessionInput } from '../storage/models';
import { formatLocalDateTime, isValidSessionInterval } from '../storage/time';
import { instantToLocalDateTime, toSyncSessionPayload } from './mapper';
import type { SyncChange } from './types';

const PREFETCH_BATCH_SIZE = 500;
const UPSERT_BATCH_SIZE = 500;

export interface PullApplyStorage {
	findBySessionUuids(sessionUuids: readonly string[]): Promise<readonly CodingSessionRecord[]>;
	upsertSyncedSessions(
		records: readonly SyncedSessionInput[],
		ownerUserId: string,
	): Promise<{ readonly applied: number; readonly skipped: number }>;
	markDeleted(sessionUuid: string, owner: BoundOwnerScope): Promise<boolean>;
}

export interface PullApplyContext {
	readonly ownerUserId: string;
	readonly platform: string;
	readonly ideName: string;
	readonly ideVersion?: string;
	readonly now?: () => Date;
}

export interface PullApplyResult {
	readonly applied: number;
	readonly skipped: number;
	readonly dirtySkippedChangeIds: readonly number[];
}

type ViewEntry =
	| { readonly kind: 'clean'; readonly record: CodingSessionRecord }
	| { readonly kind: 'dirty'; readonly record: CodingSessionRecord }
	| { readonly kind: 'foreign'; readonly record: CodingSessionRecord };

interface PendingUpsert {
	readonly input: SyncedSessionInput;
	readonly changeId: number;
	readonly sessionUuid: string;
}

function validBoundedText(value: string | null | undefined, maxLength: number): string | undefined {
	if (typeof value !== 'string') {
		return undefined;
	}
	return value.length >= 1 && value.length <= maxLength && value.trim().length > 0 ? value : undefined;
}

function convertInstant(value: string | undefined): string | undefined {
	return value === undefined ? undefined : instantToLocalDateTime(value);
}

function buildAbsentRecord(
	change: SyncChange,
	context: PullApplyContext,
	nowLocal: string,
): CodingSessionRecord | undefined {
	if (change.sessionUuid === undefined) {
		return undefined;
	}
	const projectName = validBoundedText(change.projectName, 255);
	const language = validBoundedText(change.language, 50);
	if (projectName === undefined || language === undefined) {
		return undefined;
	}
	const ideName =
		validBoundedText(change.ideName, 100) ?? validBoundedText(context.ideName, 100);
	if (ideName === undefined) {
		return undefined;
	}
	const startTime = convertInstant(change.startTime) ?? nowLocal;
	const endTime = convertInstant(change.endTime) ?? nowLocal;
	if (!isValidSessionInterval(startTime, endTime)) {
		return undefined;
	}
	const lastModified = convertInstant(change.clientModifiedAt) ?? nowLocal;
	const ideVersion =
		validBoundedText(change.ideVersion, 50) ?? validBoundedText(context.ideVersion, 50);
	return {
		sessionUuid: change.sessionUuid,
		userId: '',
		projectName,
		language,
		platform: context.platform,
		ideName,
		ideVersion: ideVersion ?? null,
		startTime,
		endTime,
		lastModified,
		isDeleted: false,
		isSynced: true,
		syncedAt: nowLocal,
		syncVersion: change.clientVersion,
		ownerUserId: context.ownerUserId,
	};
}

function buildCleanRecord(
	change: SyncChange,
	existing: CodingSessionRecord,
	context: PullApplyContext,
	nowLocal: string,
): CodingSessionRecord | undefined {
	if (change.sessionUuid === undefined) {
		return undefined;
	}
	const projectName =
		validBoundedText(change.projectName, 255) ?? validBoundedText(existing.projectName, 255);
	const language =
		validBoundedText(change.language, 50) ?? validBoundedText(existing.language, 50);
	const ideName =
		validBoundedText(change.ideName, 100) ??
		validBoundedText(existing.ideName, 100) ??
		validBoundedText(context.ideName, 100);
	if (projectName === undefined || language === undefined || ideName === undefined) {
		return undefined;
	}
	const startTime = convertInstant(change.startTime) ?? existing.startTime;
	const endTime = convertInstant(change.endTime) ?? existing.endTime;
	if (!isValidSessionInterval(startTime, endTime)) {
		return undefined;
	}
	const ideVersion =
		validBoundedText(change.ideVersion, 50) ??
		validBoundedText(existing.ideVersion, 50) ??
		validBoundedText(context.ideVersion, 50);
	return {
		sessionUuid: change.sessionUuid,
		userId: existing.userId,
		projectName,
		language,
		platform: existing.platform,
		ideName,
		ideVersion: ideVersion ?? null,
		startTime,
		endTime,
		lastModified: convertInstant(change.clientModifiedAt) ?? existing.lastModified,
		isDeleted: false,
		isSynced: true,
		syncedAt: nowLocal,
		syncVersion: change.clientVersion,
		ownerUserId: context.ownerUserId,
	};
}

function toSyncedInput(record: CodingSessionRecord, syncedAt: string): SyncedSessionInput {
	return {
		sessionUuid: record.sessionUuid,
		projectName: record.projectName,
		language: record.language,
		platform: record.platform,
		ideName: record.ideName,
		...(record.ideVersion === null ? {} : { ideVersion: record.ideVersion }),
		startTime: record.startTime,
		endTime: record.endTime,
		lastModified: record.lastModified,
		syncedAt,
		syncVersion: record.syncVersion,
	};
}

/** Applies one pull page to local storage following D4 ordering and snapshot rules. */
export async function applyPullChanges(
	storage: PullApplyStorage,
	changes: readonly SyncChange[],
	context: PullApplyContext,
): Promise<PullApplyResult> {
	if (changes.length === 0) {
		return { applied: 0, skipped: 0, dirtySkippedChangeIds: [] };
	}
	const nowDate = context.now ? context.now() : new Date();
	const nowLocal = formatLocalDateTime(nowDate);
	const sessionUuids = Array.from(
		new Set(
			changes.flatMap((change) => (change.sessionUuid === undefined ? [] : [change.sessionUuid])),
		),
	);
	const view = new Map<string, ViewEntry>();
	for (let offset = 0; offset < sessionUuids.length; offset += PREFETCH_BATCH_SIZE) {
		const chunk = sessionUuids.slice(offset, offset + PREFETCH_BATCH_SIZE);
		const rows = await storage.findBySessionUuids(chunk);
		for (const row of rows) {
			if (row.ownerUserId !== null && row.ownerUserId !== context.ownerUserId) {
				view.set(row.sessionUuid, { kind: 'foreign', record: row });
			} else if (row.isSynced) {
				view.set(row.sessionUuid, { kind: 'clean', record: row });
			} else {
				view.set(row.sessionUuid, { kind: 'dirty', record: row });
			}
		}
	}

	const pending: PendingUpsert[] = [];
	const dirtySkippedChangeIds: number[] = [];
	let applied = 0;

	const flushUpserts = async (): Promise<void> => {
		if (pending.length === 0) {
			return;
		}
		const batch = pending.splice(0, pending.length);
		for (let offset = 0; offset < batch.length; offset += UPSERT_BATCH_SIZE) {
			const chunk = batch.slice(offset, offset + UPSERT_BATCH_SIZE);
			const result = await storage.upsertSyncedSessions(
				chunk.map((entry) => entry.input),
				context.ownerUserId,
			);
			applied += result.applied;
			if (result.skipped === 0) {
				continue;
			}
			const rows = await storage.findBySessionUuids(chunk.map((entry) => entry.sessionUuid));
			const rowsByUuid = new Map<string, CodingSessionRecord>();
			for (const row of rows) {
				rowsByUuid.set(row.sessionUuid, row);
			}
			for (const entry of chunk) {
				const row = rowsByUuid.get(entry.sessionUuid);
				if (row === undefined) {
					continue;
				}
				if (row.ownerUserId !== null && row.ownerUserId !== context.ownerUserId) {
					view.set(entry.sessionUuid, { kind: 'foreign', record: row });
					continue;
				}
				if (!row.isSynced) {
					dirtySkippedChangeIds.push(entry.changeId);
					view.set(entry.sessionUuid, { kind: 'dirty', record: row });
				}
			}
		}
	};

	for (const change of changes) {
		const sessionUuid = change.sessionUuid;
		if (sessionUuid === undefined) {
			continue;
		}
		const entry = view.get(sessionUuid);
		if (change.deleted) {
			await flushUpserts();
			if (entry?.kind === 'clean') {
				if (entry.record.isDeleted) {
					applied += 1;
				} else {
					const marked = await storage.markDeleted(sessionUuid, {
						kind: 'bound',
						userId: context.ownerUserId,
					});
					if (marked) {
						applied += 1;
						view.set(sessionUuid, { kind: 'clean', record: { ...entry.record, isDeleted: true } });
					} else {
						dirtySkippedChangeIds.push(change.changeId);
					}
				}
			} else if (entry?.kind === 'dirty' && toSyncSessionPayload(entry.record) !== undefined) {
				dirtySkippedChangeIds.push(change.changeId);
			}
			continue;
		}
		if (entry?.kind === 'dirty') {
			if (toSyncSessionPayload(entry.record) !== undefined) {
				dirtySkippedChangeIds.push(change.changeId);
			}
			continue;
		}
		if (entry?.kind === 'foreign') {
			continue;
		}
		const record =
			entry === undefined
				? buildAbsentRecord(change, context, nowLocal)
				: buildCleanRecord(change, entry.record, context, nowLocal);
		if (record === undefined) {
			continue;
		}
		pending.push({ input: toSyncedInput(record, nowLocal), changeId: change.changeId, sessionUuid });
		view.set(sessionUuid, { kind: 'clean', record });
		if (pending.length >= UPSERT_BATCH_SIZE) {
			await flushUpserts();
		}
	}
	await flushUpserts();
	const totalWithUuid = changes.reduce(
		(count, change) => count + (change.sessionUuid === undefined ? 0 : 1),
		0,
	);
	return { applied, skipped: totalWithUuid - applied, dirtySkippedChangeIds };
}
