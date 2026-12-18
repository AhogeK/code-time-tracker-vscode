import { APP_ERROR_CODES, type AppErrorCode } from '../common/errors';

/** Minimal persisted-state surface satisfied by VS Code's `Memento` (`globalState`). */
export interface StateMemento {
	get(key: string): unknown;
	update(key: string, value: unknown): Thenable<void>;
}

export const SYNC_STATE_KEYS = {
	serverUserId: 'codeTimeTracker.sync.serverUserId',
	serverUserIdOrigin: 'codeTimeTracker.sync.serverUserIdOrigin',
	keyPrefix: 'codeTimeTracker.sync.keyPrefix',
	boundOrigin: 'codeTimeTracker.sync.boundOrigin',
	lastError: 'codeTimeTracker.sync.lastError',
	cursorResetPending: 'codeTimeTracker.sync.cursorResetPending',
	pendingBinding: 'codeTimeTracker.sync.pendingBinding',
	pendingReplay: 'codeTimeTracker.sync.pendingReplay',
} as const;

/**
 * Persistent replay marker for a pull pass that skipped a change because the local row was dirty.
 * `fromChangeId` is the exclusive replay position: the next change with `changeId > fromChangeId`
 * is re-delivered.
 */
export interface PendingReplay {
	readonly userId: string;
	readonly deviceId: string;
	readonly fromChangeId: number;
}

export interface SyncLastError {
	readonly code: AppErrorCode;
	readonly traceId?: string;
	readonly staticUserMessage: string;
}

export interface SyncPreviousState {
	readonly serverUserId?: string;
	readonly serverUserIdOrigin?: string;
	readonly keyPrefix?: string;
	readonly boundOrigin?: string;
	readonly lastError?: SyncLastError;
	readonly cursorResetPending: boolean;
	readonly syncEnabled: boolean;
}

/**
 * Durable non-secret journal for a multi-write binding. It never contains a raw key; the
 * one-way SHA-256 digest lets startup recovery decide whether the candidate secret landed.
 */
export interface PendingBinding {
	readonly previousState: SyncPreviousState;
	readonly candidateUserId: string;
	readonly candidateOrigin: string;
	readonly candidateKeySha256: string;
	readonly switchRequired: boolean;
	readonly previousServerUserId?: string;
	readonly previousServerUserIdOrigin?: string;
}

export type PendingBindingState =
	| { readonly status: 'none' }
	| { readonly status: 'valid'; readonly value: PendingBinding }
	| { readonly status: 'invalid' };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRACE_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const KEY_PREFIX_PATTERN = /^cttak_[A-Za-z0-9_-]{6}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;
const KNOWN_ERROR_CODES: ReadonlySet<string> = new Set(APP_ERROR_CODES);

const PENDING_KEYS = [
	'previousState',
	'candidateUserId',
	'candidateOrigin',
	'candidateKeySha256',
	'switchRequired',
	'previousServerUserId',
	'previousServerUserIdOrigin',
] as const;

const PENDING_REPLAY_KEYS = ['userId', 'deviceId', 'fromChangeId'] as const;

const PREVIOUS_STATE_KEYS = [
	'serverUserId',
	'serverUserIdOrigin',
	'keyPrefix',
	'boundOrigin',
	'lastError',
	'cursorResetPending',
	'syncEnabled',
] as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function allowedOnly(record: Record<string, unknown>, allowed: readonly string[]): boolean {
	for (const key of Object.keys(record)) {
		if (!allowed.includes(key)) {
			return false;
		}
	}
	return true;
}

function isUuid(value: unknown): value is string {
	return typeof value === 'string' && UUID_PATTERN.test(value);
}

function isCanonicalOrigin(value: unknown): value is string {
	if (typeof value !== 'string' || value.length === 0 || value.length > 512) {
		return false;
	}
	try {
		const parsed = new URL(value);
		return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.origin === value;
	} catch {
		return false;
	}
}

function isKeyPrefix(value: unknown): value is string {
	return typeof value === 'string' && KEY_PREFIX_PATTERN.test(value);
}

function parseLastError(value: unknown): SyncLastError | undefined {
	if (!isPlainRecord(value)) {
		return undefined;
	}
	if (!allowedOnly(value, ['code', 'traceId', 'staticUserMessage'])) {
		return undefined;
	}
	const code = value.code;
	const staticUserMessage = value.staticUserMessage;
	const traceId = value.traceId;
	if (
		typeof code !== 'string' ||
		!KNOWN_ERROR_CODES.has(code) ||
		typeof staticUserMessage !== 'string' ||
		staticUserMessage.trim().length === 0 ||
		staticUserMessage.length > 160 ||
		CONTROL_CHARACTER_PATTERN.test(staticUserMessage)
	) {
		return undefined;
	}
	if (traceId !== undefined && (typeof traceId !== 'string' || !TRACE_ID_PATTERN.test(traceId))) {
		return undefined;
	}
	return {
		code: code as AppErrorCode,
		...(traceId === undefined ? {} : { traceId }),
		staticUserMessage,
	};
}

function parsePendingReplay(value: unknown): PendingReplay | undefined {
	if (!isPlainRecord(value) || !allowedOnly(value, PENDING_REPLAY_KEYS)) {
		return undefined;
	}
	const userId = value.userId;
	const deviceId = value.deviceId;
	const fromChangeId = value.fromChangeId;
	if (
		!isUuid(userId) ||
		!isUuid(deviceId) ||
		typeof fromChangeId !== 'number' ||
		!Number.isSafeInteger(fromChangeId) ||
		fromChangeId < 0
	) {
		return undefined;
	}
	return { userId, deviceId, fromChangeId };
}

function parsePreviousState(value: unknown): SyncPreviousState | undefined {
	if (!isPlainRecord(value)) {
		return undefined;
	}
	if (!allowedOnly(value, PREVIOUS_STATE_KEYS)) {
		return undefined;
	}
	const serverUserId = value.serverUserId;
	const serverUserIdOrigin = value.serverUserIdOrigin;
	const keyPrefix = value.keyPrefix;
	const boundOrigin = value.boundOrigin;
	const cursorResetPending = value.cursorResetPending;
	const syncEnabled = value.syncEnabled;
	if (serverUserId !== undefined && !isUuid(serverUserId)) {
		return undefined;
	}
	if (serverUserIdOrigin !== undefined && !isCanonicalOrigin(serverUserIdOrigin)) {
		return undefined;
	}
	if (keyPrefix !== undefined && !isKeyPrefix(keyPrefix)) {
		return undefined;
	}
	if (boundOrigin !== undefined && !isCanonicalOrigin(boundOrigin)) {
		return undefined;
	}
	if (typeof cursorResetPending !== 'boolean' || typeof syncEnabled !== 'boolean') {
		return undefined;
	}
	let lastError: SyncLastError | undefined;
	if (value.lastError !== undefined) {
		lastError = parseLastError(value.lastError);
		if (lastError === undefined) {
			return undefined;
		}
	}
	return {
		...(serverUserId === undefined ? {} : { serverUserId }),
		...(serverUserIdOrigin === undefined ? {} : { serverUserIdOrigin }),
		...(keyPrefix === undefined ? {} : { keyPrefix }),
		...(boundOrigin === undefined ? {} : { boundOrigin }),
		...(lastError === undefined ? {} : { lastError }),
		cursorResetPending,
		syncEnabled,
	};
}

function parsePendingBinding(value: unknown): PendingBinding | undefined {
	if (!isPlainRecord(value) || !allowedOnly(value, PENDING_KEYS)) {
		return undefined;
	}
	const previousState = parsePreviousState(value.previousState);
	const candidateUserId = value.candidateUserId;
	const candidateOrigin = value.candidateOrigin;
	const candidateKeySha256 = value.candidateKeySha256;
	const switchRequired = value.switchRequired;
	const previousServerUserId = value.previousServerUserId;
	const previousServerUserIdOrigin = value.previousServerUserIdOrigin;
	if (
		previousState === undefined ||
		!isUuid(candidateUserId) ||
		!isCanonicalOrigin(candidateOrigin) ||
		typeof candidateKeySha256 !== 'string' ||
		!SHA256_PATTERN.test(candidateKeySha256) ||
		typeof switchRequired !== 'boolean'
	) {
		return undefined;
	}
	if (switchRequired) {
		if (
			!isUuid(previousServerUserId) ||
			!isCanonicalOrigin(previousServerUserIdOrigin) ||
			previousServerUserIdOrigin !== candidateOrigin
		) {
			return undefined;
		}
	} else if (previousServerUserId !== undefined || previousServerUserIdOrigin !== undefined) {
		return undefined;
	}
	return {
		previousState,
		candidateUserId,
		candidateOrigin,
		candidateKeySha256,
		switchRequired,
		...(switchRequired
			? {
					previousServerUserId,
					previousServerUserIdOrigin,
				}
			: {}),
	};
}

/** Persisted non-secret sync metadata; malformed fields are ignored except the fail-closed journal. */
export class SyncStateStore {
	constructor(private readonly memento: StateMemento) {}

	private get rawServerUserId(): unknown {
		return this.memento.get(SYNC_STATE_KEYS.serverUserId);
	}

	get serverUserId(): string | undefined {
		const value = this.rawServerUserId;
		return isUuid(value) ? value : undefined;
	}

	async setServerUserId(value: string | undefined): Promise<void> {
		if (value !== undefined && !isUuid(value)) {
			throw new Error('Invalid server user id.');
		}
		await this.memento.update(SYNC_STATE_KEYS.serverUserId, value);
	}

	get serverUserIdOrigin(): string | undefined {
		const value = this.memento.get(SYNC_STATE_KEYS.serverUserIdOrigin);
		return isCanonicalOrigin(value) ? value : undefined;
	}

	async setServerUserIdOrigin(value: string | undefined): Promise<void> {
		if (value !== undefined && !isCanonicalOrigin(value)) {
			throw new Error('Invalid server user origin.');
		}
		await this.memento.update(SYNC_STATE_KEYS.serverUserIdOrigin, value);
	}

	get keyPrefix(): string | undefined {
		const value = this.memento.get(SYNC_STATE_KEYS.keyPrefix);
		return isKeyPrefix(value) ? value : undefined;
	}

	async setKeyPrefix(value: string | undefined): Promise<void> {
		if (value !== undefined && !isKeyPrefix(value)) {
			throw new Error('Invalid API key prefix.');
		}
		await this.memento.update(SYNC_STATE_KEYS.keyPrefix, value);
	}

	get boundOrigin(): string | undefined {
		const value = this.memento.get(SYNC_STATE_KEYS.boundOrigin);
		return isCanonicalOrigin(value) ? value : undefined;
	}

	async setBoundOrigin(value: string | undefined): Promise<void> {
		if (value !== undefined && !isCanonicalOrigin(value)) {
			throw new Error('Invalid bound origin.');
		}
		await this.memento.update(SYNC_STATE_KEYS.boundOrigin, value);
	}

	get lastError(): SyncLastError | undefined {
		return parseLastError(this.memento.get(SYNC_STATE_KEYS.lastError));
	}

	async setLastError(value: SyncLastError | undefined): Promise<void> {
		if (value !== undefined) {
			const valid = parseLastError(value);
			if (valid === undefined) {
				throw new Error('Invalid sync error state.');
			}
			await this.memento.update(SYNC_STATE_KEYS.lastError, valid);
			return;
		}
		await this.memento.update(SYNC_STATE_KEYS.lastError, undefined);
	}

	get cursorResetPending(): boolean {
		return this.memento.get(SYNC_STATE_KEYS.cursorResetPending) === true;
	}

	async setCursorResetPending(value: boolean): Promise<void> {
		await this.memento.update(SYNC_STATE_KEYS.cursorResetPending, value);
	}

	get pendingBinding(): PendingBindingState {
		const raw = this.memento.get(SYNC_STATE_KEYS.pendingBinding);
		if (raw === undefined) {
			return { status: 'none' };
		}
		const parsed = parsePendingBinding(raw);
		return parsed === undefined ? { status: 'invalid' } : { status: 'valid', value: parsed };
	}

	get pendingReplay(): PendingReplay | undefined {
		return parsePendingReplay(this.memento.get(SYNC_STATE_KEYS.pendingReplay));
	}

	async setPendingReplay(value: PendingReplay | undefined): Promise<void> {
		if (value === undefined) {
			await this.memento.update(SYNC_STATE_KEYS.pendingReplay, undefined);
			return;
		}
		if (parsePendingReplay(value) === undefined) {
			throw new Error('Invalid pending replay marker.');
		}
		await this.memento.update(SYNC_STATE_KEYS.pendingReplay, value);
	}

	async setPendingBinding(value: PendingBinding | undefined): Promise<void> {
		if (value === undefined) {
			await this.memento.update(SYNC_STATE_KEYS.pendingBinding, undefined);
			return;
		}
		if (parsePendingBinding(value) === undefined) {
			throw new Error('Invalid pending binding journal.');
		}
		await this.memento.update(SYNC_STATE_KEYS.pendingBinding, value);
	}

	/** Captures the non-secret state fields needed for rollback or crash recovery. */
	async snapshot(previousSyncEnabled: boolean): Promise<SyncPreviousState> {
		return {
			...(this.serverUserId === undefined ? {} : { serverUserId: this.serverUserId }),
			...(this.serverUserIdOrigin === undefined ? {} : { serverUserIdOrigin: this.serverUserIdOrigin }),
			...(this.keyPrefix === undefined ? {} : { keyPrefix: this.keyPrefix }),
			...(this.boundOrigin === undefined ? {} : { boundOrigin: this.boundOrigin }),
			...(this.lastError === undefined ? {} : { lastError: this.lastError }),
			cursorResetPending: this.cursorResetPending,
			syncEnabled: previousSyncEnabled,
		};
	}

	async restore(previous: SyncPreviousState): Promise<void> {
		await this.setServerUserId(previous.serverUserId);
		await this.setServerUserIdOrigin(previous.serverUserIdOrigin);
		await this.setKeyPrefix(previous.keyPrefix);
		await this.setBoundOrigin(previous.boundOrigin);
		await this.setLastError(previous.lastError);
		await this.setCursorResetPending(previous.cursorResetPending);
	}
}
