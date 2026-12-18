import type { SecretStorageLike } from '../common/secrets';
import type { StateMemento } from '../sync/state';

const SECRET_BODY = 'abcdefghijklmnopqrstuvwxyz012345';
const BASE_PREFIX = 'Ab-_cd12';

/** Builds valid-shaped synthetic keys without literal long token patterns in source. */
export function syntheticKey(prefixTail = '12', secret = SECRET_BODY): string {
	const prefix = BASE_PREFIX.slice(0, 6) + prefixTail;
	return ['cttak', prefix, secret].join('_');
}

export function syntheticKeyWithDisplayPrefix(prefixTail: string, secret = SECRET_BODY): string {
	return syntheticKey(prefixTail, secret);
}

export class MemorySecretStorage implements SecretStorageLike {
	readonly values = new Map<string, string>();

	async get(key: string): Promise<string | undefined> {
		return this.values.get(key);
	}

	async store(key: string, value: string): Promise<void> {
		this.values.set(key, value);
	}

	async delete(key: string): Promise<void> {
		this.values.delete(key);
	}
}

export class MemoryMemento implements StateMemento {
	readonly values = new Map<string, unknown>();

	get(key: string): unknown {
		const value = this.values.get(key);
		return value === undefined ? undefined : JSON.parse(JSON.stringify(value)) as unknown;
	}

	async update(key: string, value: unknown): Promise<void> {
		if (value === undefined) {
			this.values.delete(key);
			return;
		}
		this.values.set(key, JSON.parse(JSON.stringify(value)) as unknown);
	}
}

export interface MemoryStorageState {
	installationId: string;
	lastSyncAt: string | null;
	switchCalls: Array<{ previousUserId: string; installationId: string; deviceId: string; syncedAt: string }>;
	failSwitch?: boolean;
}

export function createMemoryStorage(installationId = '11111111-1111-4111-8111-111111111111'): {
	storage: {
		getOrCreateInstallationId(): Promise<string>;
		switchAccount(previousUserId: string, installationId: string, deviceId: string, syncedAt: string): Promise<unknown>;
		getLastSyncAt(deviceId: string): Promise<string | null>;
	};
	state: MemoryStorageState;
} {
	const state: MemoryStorageState = { installationId, lastSyncAt: null, switchCalls: [] };
	const storage = {
		async getOrCreateInstallationId(): Promise<string> {
			return state.installationId;
		},
		async switchAccount(
			previousUserId: string,
			installationId: string,
			deviceId: string,
			syncedAt: string,
		): Promise<unknown> {
			state.switchCalls.push({ previousUserId, installationId, deviceId, syncedAt });
			if (state.failSwitch) {
				throw new Error('switch failed');
			}
			return { claimed: 0, markedSynced: 1, cursorRowsDeleted: 1 };
		},
		async getLastSyncAt(_deviceId: string): Promise<string | null> {
			return state.lastSyncAt;
		},
	};
	return { storage, state };
}
