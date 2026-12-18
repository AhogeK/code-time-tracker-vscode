/** Explicit account scope; omission is a type error so bound reads cannot silently become global. */
export interface BoundOwnerScope {
	readonly kind: 'bound';
	readonly userId: string;
}

export type OwnerScope = BoundOwnerScope | { readonly kind: 'unbound' };

export const MAX_EXPORT_QUERY_LIMIT = 100_000;

/** Mirror of the shared `coding_sessions` row, camelCase for TypeScript consumers. */
export interface CodingSessionRecord {
	readonly sessionUuid: string;
	readonly userId: string;
	readonly projectName: string;
	readonly language: string;
	readonly platform: string;
	readonly ideName: string;
	readonly ideVersion: string | null;
	readonly startTime: string;
	readonly endTime: string;
	readonly lastModified: string;
	readonly isDeleted: boolean;
	readonly isSynced: boolean;
	readonly syncedAt: string | null;
	readonly syncVersion: number;
	readonly ownerUserId: string | null;
}

export interface NewSessionInput {
	readonly projectName: string;
	readonly language: string;
	readonly platform: string;
	readonly ideName: string;
	readonly ideVersion?: string;
	readonly startTime: string;
	readonly endTime: string;
}

/** Input for a server-authoritative upsert; P7 builds these from pull DTOs. */
export interface SyncedSessionInput {
	readonly sessionUuid: string;
	readonly projectName: string;
	readonly language: string;
	readonly platform: string;
	readonly ideName: string;
	readonly ideVersion?: string;
	readonly startTime: string;
	readonly endTime: string;
	readonly lastModified: string;
	readonly syncedAt: string;
	readonly syncVersion: number;
}

/** Guarded clean-mark identity captured from a push snapshot. */
export interface SyncedMarkRow {
	readonly sessionUuid: string;
	readonly syncVersion: number;
	readonly lastModified: string;
}

/**
 * Input for P2 tracking checkpoints; the caller owns the session identity.
 *
 * Times are epoch milliseconds so the storage layer can convert them to local wall-clock text;
 * `last_modified` is owned by the storage layer (write timestamp).
 */
export interface SessionCheckpointInput {
	readonly sessionUuid: string;
	readonly projectName: string;
	readonly language: string;
	readonly platform: string;
	readonly ideName: string;
	readonly ideVersion?: string;
	readonly startTimeMs: number;
	readonly endTimeMs: number;
}

/** Input for P5 import; preserves JetBrains-compatible identity/timestamps. */
export interface ImportSessionInput {
	readonly sessionUuid: string;
	readonly userId: string;
	readonly projectName: string;
	readonly language: string;
	readonly platform: string;
	readonly ideName: string;
	readonly ideVersion?: string;
	readonly startTime: string;
	readonly endTime: string;
	readonly lastModified: string;
}
