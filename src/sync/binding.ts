import { createHash } from 'crypto';
import { AppError, type AppErrorCode } from '../common/errors';
import { displayApiKeyPrefix } from '../common/secrets';
import { formatLocalDateTime } from '../storage/time';
import type { SyncApi } from './api';
import { buildDeviceMetadata, withDeviceRecovery as runWithDeviceRecovery } from './device';
import { SyncHttpError, requireCanonicalServerUrl } from './http';
import type { PendingBinding, SyncLastError, SyncPreviousState, SyncStateStore } from './state';
import { canonicalizeServerUrl, type CanonicalServerUrl } from './server-url';

const KEY_SHAPE_PATTERN = /^cttak_[A-Za-z0-9_-]{8}_[A-Za-z0-9_-]{32}$/;
const TRACE_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

export const SYNC_BINDING_BUSY_MESSAGE = 'A sync binding operation is already in progress.';

/** True only when the binding gate is held by another operation, not for other config errors. */
export function isSyncBindingBusyError(error: unknown): boolean {
	return (
		error instanceof AppError &&
		error.code === 'CONFIG_INVALID' &&
		error.message === SYNC_BINDING_BUSY_MESSAGE
	);
}

export interface SyncStoragePort {
	getOrCreateInstallationId(): Promise<string>;
	switchAccount(
		previousUserId: string,
		installationId: string,
		deviceId: string,
		syncedAt: string,
	): Promise<unknown>;
	getLastSyncAt(deviceId: string): Promise<string | null>;
}

export interface SyncBindingResult {
	readonly serverUserId: string;
	readonly apiKeyPrefix: string;
}

export interface SyncStatus {
	readonly bound: boolean;
	readonly apiKeyPrefix?: string;
	readonly serverUserId?: string;
	readonly lastSyncAt?: string;
	readonly lastError?: SyncLastError;
}

export interface SyncBindingDeps {
	readonly keyStore: {
		get(): Promise<string | undefined>;
		save(rawKey: string): Promise<void>;
		clear(): Promise<void>;
	};
	readonly state: SyncStateStore;
	readonly storage: SyncStoragePort;
	readonly getServerUrl: () => string;
	readonly createApi: (server: CanonicalServerUrl, expectedOrigin: string) => SyncApi;
	readonly buildDeviceMetadata?: (deviceId: string) => ReturnType<typeof buildDeviceMetadata>;
	readonly getSyncEnabled?: () => boolean;
	readonly setSyncEnabled?: (enabled: boolean) => Promise<void>;
	readonly getProxyIssue?: () => string | undefined;
	readonly now?: () => Date;
	readonly onOwnerChange?: (userId: string | null) => void | Promise<void>;
	readonly publicErrorMessage?: (error: AppError) => string;
	readonly logger?: { warn(message: string, error?: unknown): void };
}

export interface SyncBindingService {
	initialize(): Promise<void>;
	bindApiKey(rawKey: string): Promise<SyncBindingResult>;
	testConnection(): Promise<SyncBindingResult>;
	unbindApiKey(): Promise<void>;
	getStatus(): Promise<SyncStatus>;
	withDeviceRecovery<T>(operation: (apiKey: string, api: SyncApi) => Promise<T>): Promise<T>;
	recoverPendingBinding(): Promise<void>;
	assertSyncReady(): Promise<void>;
	recordFailure(error: AppError): Promise<void>;
	clearFailure(): Promise<void>;
}

function configError(message: string, hint?: string): AppError {
	return new AppError({ code: 'CONFIG_INVALID', message, hint });
}

/** Failures with a dedicated public message so the user can act on them. */
function syncError(code: AppErrorCode, message: string, hint?: string): AppError {
	return new AppError({ code, message, hint });
}

function isKeyShape(value: string | undefined): value is string {
	return typeof value === 'string' && KEY_SHAPE_PATTERN.test(value);
}

function validateKey(rawKey: string): string {
	const key = rawKey.trim();
	if (!isKeyShape(key)) {
		throw syncError(
			'SYNC_INVALID_KEY',
			'The API key format is invalid.',
			'Paste a ctt-server API key in the cttak_<8 characters>_<32 characters> format.',
		);
	}
	return key;
}

function keyFingerprint(key: string): string {
	return createHash('sha256').update(key, 'utf8').digest('hex');
}

function staticErrorMessage(code: AppErrorCode): string {
	switch (code) {
		case 'SYNC_AUTH_FAILED':
			return 'The sync API key was rejected.';
		case 'SYNC_DEVICE_CONFLICT':
			return 'This device is registered to another account.';
		case 'SYNC_DEVICE_REVOKED':
			return 'This device is no longer registered for sync.';
		case 'SYNC_RATE_LIMITED':
			return 'The sync server is rate limiting requests.';
		case 'SYNC_NETWORK':
			return 'The sync server could not be reached.';
		case 'SYNC_NOT_CONFIGURED':
			return 'Cloud sync is not configured.';
		case 'SYNC_INVALID_KEY':
			return 'The API key format is invalid.';
		case 'SYNC_NOT_BOUND':
			return 'The sync API key is not bound to this server URL.';
		case 'SYNC_PROXY_UNSUPPORTED':
			return 'Cloud sync cannot be used while a proxy is configured.';
		case 'SYNC_RECOVERY_REQUIRED':
			return 'The sync binding state needs recovery.';
		case 'SYNC_REQUEST_REJECTED':
			return 'The sync server rejected the sync request.';
		default:
			return 'The sync request failed.';
	}
}

function cleanStaticMessage(value: string, fallback: string): string {
	const trimmed = value.trim();
	if (trimmed.length === 0 || CONTROL_CHARACTER_PATTERN.test(trimmed)) {
		return fallback;
	}
	return trimmed.slice(0, 160);
}

function resolveServerUrl(raw: string): CanonicalServerUrl {
	if (raw.trim().length === 0) {
		throw new AppError({
			code: 'SYNC_NOT_CONFIGURED',
			message: 'Cloud sync is not configured.',
			hint: 'Set codeTimeTracker.sync.serverUrl first.',
		});
	}
	return requireCanonicalServerUrl(raw);
}

function tryResolveServerUrl(raw: string): CanonicalServerUrl | undefined {
	const result = canonicalizeServerUrl(raw);
	return result.ok ? result.value : undefined;
}

/** Single owner of API-key binding, origin checks, device registration and persisted sync state. */
export function createSyncBindingService(deps: SyncBindingDeps): SyncBindingService {
	const state = deps.state;
	const now = deps.now ?? (() => new Date());
	const makeMetadata = deps.buildDeviceMetadata ?? ((deviceId) => {
		// Tests always inject the builder; runtime adapters also inject it so hostname is bounded.
		return buildDeviceMetadata({
			deviceId,
			hostname: '',
			platform: process.platform,
			ideVersion: '',
			appVersion: '',
		});
	});

	let gateHeld = false;

	const notifyOwner = async (userId: string | null): Promise<void> => {
		if (deps.onOwnerChange === undefined) {
			return;
		}
		try {
			await deps.onOwnerChange(userId);
		} catch (error: unknown) {
			deps.logger?.warn('Sync owner notification failed.', safeErrorForLog(error));
		}
	};

	const resolveCurrentOwner = async (): Promise<string | null> => {
		if (state.pendingBinding.status !== 'none') {
			return null;
		}
		const key = await deps.keyStore.get();
		if (!isKeyShape(key)) {
			return null;
		}
		const server = tryResolveServerUrl(deps.getServerUrl());
		if (server === undefined || state.boundOrigin !== server.origin) {
			return null;
		}
		return state.serverUserId ?? null;
	};

	const assertProxyAllowed = (): void => {
		const issue = deps.getProxyIssue?.();
		if (issue !== undefined) {
			throw syncError(
				'SYNC_PROXY_UNSUPPORTED',
				issue,
				'Clear http.proxy and proxy environment variables, then try again.',
			);
		}
	};

	const assertReadyLocked = async (): Promise<{ key: string; server: CanonicalServerUrl; api: SyncApi }> => {
		if (state.pendingBinding.status !== 'none') {
			throw syncError(
				'SYNC_RECOVERY_REQUIRED',
				'Sync binding recovery is required.',
				'Restart VS Code to recover the pending sync binding, or bind the API key again.',
			);
		}
		const rawKey = await deps.keyStore.get();
		if (rawKey === undefined) {
			throw syncError('SYNC_NOT_CONFIGURED', 'Cloud sync is not configured.', 'Bind an API key first.');
		}
		const key = validateKey(rawKey);
		const server = resolveServerUrl(deps.getServerUrl());
		if (state.boundOrigin === undefined || state.boundOrigin !== server.origin) {
			throw syncError(
				'SYNC_NOT_BOUND',
				'The sync API key is not bound to this server origin.',
				'Bind the API key again for the configured server URL.',
			);
		}
		assertProxyAllowed();
		const api = deps.createApi(server, state.boundOrigin);
		return { key, server, api };
	};

	/**
	 * Restores the captured key/config/state after a failed bind. The journal is cleared only after
	 * every rollback step succeeded, so a failed rollback leaves the journal for startup recovery.
	 */
	const restorePrevious = async (previousKey: string | undefined, previous: SyncPreviousState): Promise<void> => {
		if (previousKey === undefined) {
			if (typeof deps.keyStore.clear === 'function') {
				await deps.keyStore.clear();
			}
		} else {
			await deps.keyStore.save(previousKey);
		}
		await state.restore(previous);
		if (deps.setSyncEnabled !== undefined) {
			await deps.setSyncEnabled(previous.syncEnabled);
		}
		await state.setPendingBinding(undefined);
	};

	/** Returns true when recovery already published the owner change to the caller. */
	const recoverPendingBindingLocked = async (): Promise<boolean> => {
		const pending = state.pendingBinding;
		if (pending.status === 'none') {
			return false;
		}
		if (pending.status === 'invalid') {
			throw syncError(
				'SYNC_RECOVERY_REQUIRED',
				'The sync binding journal is invalid.',
				'Run "Unbind API Key" to reset the binding, then bind the API key again.',
			);
		}
		const journal = pending.value;
		const currentKey = await deps.keyStore.get();
		const candidateSaved = isKeyShape(currentKey) && keyFingerprint(currentKey) === journal.candidateKeySha256;
		if (!candidateSaved) {
			await state.restore(journal.previousState);
			if (deps.setSyncEnabled !== undefined) {
				await deps.setSyncEnabled(journal.previousState.syncEnabled);
			}
			await state.setPendingBinding(undefined);
			await notifyOwner(await resolveCurrentOwner());
			return true;
		}
		const installationId = journal.switchRequired ? await deps.storage.getOrCreateInstallationId() : undefined;
		if (deps.setSyncEnabled !== undefined) {
			await deps.setSyncEnabled(true);
		}
		await state.setServerUserId(journal.candidateUserId);
		await state.setServerUserIdOrigin(journal.candidateOrigin);
		await state.setKeyPrefix(displayApiKeyPrefix(currentKey));
		await state.setBoundOrigin(journal.candidateOrigin);
		await state.setLastError(undefined);
		if (journal.switchRequired) {
			if (
				journal.previousServerUserId === undefined ||
				journal.previousServerUserIdOrigin === undefined ||
				installationId === undefined
			) {
				throw configError(
					'The pending sync binding journal is incomplete.',
					'Restart VS Code and bind the API key again.',
				);
			}
			await state.setCursorResetPending(true);
			await deps.storage.switchAccount(
				journal.previousServerUserId,
				installationId,
				installationId,
				formatLocalDateTime(now()),
			);
		}
		await state.setPendingBinding(undefined);
		await notifyOwner(await resolveCurrentOwner());
		return true;
	};

	const withGate = async <T>(task: () => Promise<T>): Promise<T> => {
		if (gateHeld) {
			throw configError(
				SYNC_BINDING_BUSY_MESSAGE,
				'Wait for the current operation to finish.',
			);
		}
		gateHeld = true;
		try {
			return await task();
		} finally {
			gateHeld = false;
		}
	};

	const safeErrorForLog = (error: unknown): AppError | string => {
		if (error instanceof AppError) {
			return new AppError({
				code: error.code,
				message: error.message,
				...(error.traceId === undefined ? {} : { traceId: error.traceId }),
			});
		}
		return 'unexpected error';
	};

	const service: SyncBindingService = {
		async initialize(): Promise<void> {
			await withGate(async () => {
				const recovered = await recoverPendingBindingLocked();
				if (!recovered) {
					await notifyOwner(await resolveCurrentOwner());
				}
			});
		},

		async bindApiKey(rawKey: string): Promise<SyncBindingResult> {
			return withGate(async () => {
				await recoverPendingBindingLocked();
				const key = validateKey(rawKey);
				const server = resolveServerUrl(deps.getServerUrl());
				assertProxyAllowed();
				const installationId = await deps.storage.getOrCreateInstallationId();
				const api = deps.createApi(server, server.origin);
				const currentUser = await api.getCurrentUser(key);
				const metadata = makeMetadata(installationId);
				const registered = await api.registerDevice(key, metadata);
				if (registered.id !== installationId) {
					throw new SyncHttpError({
						code: 'SYNC_SERVER',
						message: 'The sync server returned an unexpected device identity.',
					});
				}

				const previousState = await state.snapshot(deps.getSyncEnabled?.() ?? false);
				const previousKey = await deps.keyStore.get();
				const previousUserId = previousState.serverUserId;
				const previousOrigin = previousState.serverUserIdOrigin;
				const switchRequired =
					previousUserId !== undefined &&
					previousOrigin === server.origin &&
					previousUserId !== currentUser.id;
				const journal: PendingBinding = {
					previousState,
					candidateUserId: currentUser.id,
					candidateOrigin: server.origin,
					candidateKeySha256: keyFingerprint(key),
					switchRequired,
					...(switchRequired
						? {
								previousServerUserId: previousUserId,
								previousServerUserIdOrigin: server.origin,
							}
						: {}),
				};
				await state.setPendingBinding(journal);
				let switched = false;
				try {
					await deps.keyStore.save(key);
					if (deps.setSyncEnabled !== undefined) {
						await deps.setSyncEnabled(true);
					}
					await state.setServerUserId(currentUser.id);
					await state.setServerUserIdOrigin(server.origin);
					await state.setKeyPrefix(displayApiKeyPrefix(key));
					await state.setBoundOrigin(server.origin);
					await state.setLastError(undefined);
					if (switchRequired && previousUserId !== undefined) {
						await state.setCursorResetPending(true);
						await deps.storage.switchAccount(
							previousUserId,
							installationId,
							installationId,
							formatLocalDateTime(now()),
						);
						switched = true;
					}
					try {
						await state.setPendingBinding(undefined);
					} catch {
						throw configError(
							'The sync binding could not be finalized.',
							'Restart VS Code to recover the pending sync binding.',
						);
					}
					await notifyOwner(currentUser.id);
					return {
						serverUserId: currentUser.id,
						apiKeyPrefix: displayApiKeyPrefix(key),
					};
				} catch (error: unknown) {
					if (switched) {
						throw error;
					}
					try {
						await restorePrevious(previousKey, previousState);
					} catch (rollbackError: unknown) {
						// The journal survives a failed rollback, so startup recovery can still
						// finish it; the original failure stays the reported cause.
						deps.logger?.warn('Sync binding rollback failed.', safeErrorForLog(rollbackError));
					}
					throw error;
				}
			});
		},

		async testConnection(): Promise<SyncBindingResult> {
			return withGate(async () => {
				const ready = await assertReadyLocked();
				const currentUser = await ready.api.getCurrentUser(ready.key);
				return {
					serverUserId: currentUser.id,
					apiKeyPrefix: displayApiKeyPrefix(ready.key),
				};
			});
		},

		async unbindApiKey(): Promise<void> {
			await withGate(async () => {
				const invalidJournal = state.pendingBinding.status === 'invalid';
				if (!invalidJournal) {
					await recoverPendingBindingLocked();
				}
				if (deps.setSyncEnabled !== undefined) {
					await deps.setSyncEnabled(false);
				}
				await deps.keyStore.clear();
				await state.setBoundOrigin(undefined);
				await state.setKeyPrefix(undefined);
				await state.setLastError(undefined);
				if (invalidJournal) {
					// The unreadable journal cannot tell whether the staged owner was ever switched,
					// so discard the candidate owner and force a cursor reset: the next bind starts
					// from a clean first-bind state. The journal is cleared only after every teardown
					// step succeeded, so a failed unbind still fails closed on automatic paths.
					await state.setServerUserId(undefined);
					await state.setServerUserIdOrigin(undefined);
					await state.setCursorResetPending(true);
					await state.setPendingBinding(undefined);
				}
				await notifyOwner(null);
			});
		},

		async getStatus(): Promise<SyncStatus> {
			const pending = state.pendingBinding;
			const server = tryResolveServerUrl(deps.getServerUrl());
			const key = await deps.keyStore.get();
			const keyValid = isKeyShape(key);
			const bound =
				pending.status === 'none' &&
				keyValid &&
				server !== undefined &&
				state.boundOrigin === server.origin;
			let lastSyncAt: string | null = null;
			try {
				const deviceId = await deps.storage.getOrCreateInstallationId();
				lastSyncAt = await deps.storage.getLastSyncAt(deviceId);
			} catch {
				lastSyncAt = null;
			}
			const lastError = state.lastError;
			const serverUserId = state.serverUserId;
			return {
				bound,
				...(bound && keyValid ? { apiKeyPrefix: displayApiKeyPrefix(key) } : {}),
				...(serverUserId === undefined ? {} : { serverUserId }),
				...(lastSyncAt === null ? {} : { lastSyncAt }),
				...(lastError === undefined ? {} : { lastError }),
			};
		},

		async withDeviceRecovery<T>(operation: (apiKey: string, api: SyncApi) => Promise<T>): Promise<T> {
			return withGate(async () => {
				const ready = await assertReadyLocked();
				const installationId = await deps.storage.getOrCreateInstallationId();
				const metadata = makeMetadata(installationId);
				return runWithDeviceRecovery(
					() => operation(ready.key, ready.api),
					async () => {
						const registered = await ready.api.registerDevice(ready.key, metadata);
						if (registered.id !== installationId) {
							throw new SyncHttpError({
								code: 'SYNC_SERVER',
								message: 'The sync server returned an unexpected device identity.',
							});
						}
					},
				);
			});
		},

		async recoverPendingBinding(): Promise<void> {
			await withGate(async () => {
				await recoverPendingBindingLocked();
			});
		},

		async assertSyncReady(): Promise<void> {
			if (gateHeld) {
				throw configError('A sync operation is already in progress.', 'Wait for the current operation to finish.');
			}
			if (state.pendingBinding.status !== 'none') {
				throw syncError(
					'SYNC_RECOVERY_REQUIRED',
					'Sync binding recovery is required.',
					'Restart VS Code to recover the pending sync binding, or bind the API key again.',
				);
			}
			const key = await deps.keyStore.get();
			if (key === undefined) {
				throw syncError('SYNC_NOT_CONFIGURED', 'Cloud sync is not configured.', 'Bind an API key first.');
			}
			validateKey(key);
			const server = resolveServerUrl(deps.getServerUrl());
			if (state.boundOrigin === undefined || state.boundOrigin !== server.origin) {
				throw syncError(
					'SYNC_NOT_BOUND',
					'The sync API key is not bound to this server origin.',
					'Bind the API key again for the configured server URL.',
				);
			}
			assertProxyAllowed();
		},

		async recordFailure(error: AppError): Promise<void> {
			const fallback = staticErrorMessage(error.code);
			const provided = deps.publicErrorMessage?.(error) ?? fallback;
			const staticUserMessage = cleanStaticMessage(provided, fallback);
			await state.setLastError({
				code: error.code,
				...(error.traceId !== undefined && TRACE_ID_PATTERN.test(error.traceId)
					? { traceId: error.traceId }
					: {}),
				staticUserMessage,
			});
		},

		async clearFailure(): Promise<void> {
			await state.setLastError(undefined);
		},
	};
	return service;
}

export { isKeyShape, validateKey, keyFingerprint };
