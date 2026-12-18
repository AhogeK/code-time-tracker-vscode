/**
 * Wire DTOs for the ctt-server sync endpoints (`POST /api/v1/sync/pull` and
 * `POST /api/v1/sync/push`), verified against ctt-server `sync/dto/*.java` on 2026-12-19.
 *
 * These types carry server field names verbatim; mapping to/from local storage shapes lives in
 * `mapper.ts` and `applier.ts`. Timestamps are UTC ISO-8601 instant strings as sent on the wire.
 */

export type SyncChangeOp = 'UPSERT' | 'DELETE';

export interface SyncPullRequest {
	readonly deviceId: string;
	readonly lastPulledChangeId: number;
	/** Replay escape hatch: re-read from this change id even though the server watermark is ahead. */
	readonly replayFromChangeId?: number;
}

/** One change-log entry plus the winning session snapshot (optional fields absent → undefined). */
export interface SyncChange {
	readonly changeId: number;
	readonly sessionId: string;
	/** Null/absent when the server physically removed the session (DELETE fallback). */
	readonly sessionUuid?: string;
	readonly op: SyncChangeOp;
	readonly serverVersion: number;
	readonly happenedAt?: string;
	readonly projectName?: string;
	readonly language?: string;
	readonly startTime?: string;
	readonly endTime?: string;
	readonly clientModifiedAt?: string;
	readonly clientVersion: number;
	readonly ideName?: string;
	readonly ideVersion?: string;
	readonly deleted: boolean;
}

export interface SyncPullResponse {
	readonly changes: readonly SyncChange[];
	readonly nextCursor: number;
	readonly hasMore: boolean;
}

/** A session state submitted for push; `deleted` is always false under the v1 local-delete policy. */
export interface SyncSessionPayload {
	readonly sessionUuid: string;
	readonly projectName: string;
	readonly language: string;
	readonly startTime: string;
	readonly endTime: string;
	readonly clientModifiedAt: string;
	readonly clientVersion: number;
	readonly ideName?: string;
	readonly ideVersion?: string;
	readonly deleted: boolean;
}

export interface SyncPushRequest {
	readonly deviceId: string;
	readonly sessions: readonly SyncSessionPayload[];
}

/** Push `nextCursor` is the user's highest change id; it is never used as a pull cursor. */
export interface SyncPushResponse {
	readonly nextCursor: number;
}
