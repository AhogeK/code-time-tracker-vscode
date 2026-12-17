import { AppError } from './errors';

export const API_KEY_SECRET_KEY = 'codeTimeTracker.apiKey';

/** Narrow view of `vscode.SecretStorage` so the store is testable without the host. */
export interface SecretStorageLike {
	get(key: string): Thenable<string | undefined>;
	store(key: string, value: string): Thenable<void>;
	delete(key: string): Thenable<void>;
}

/** Stores the user's API key in `context.secrets`; nothing else may persist the raw key. */
export class ApiKeyStore {
	constructor(private readonly secrets: SecretStorageLike) {}

	async get(): Promise<string | undefined> {
		const stored = await this.secrets.get(API_KEY_SECRET_KEY);
		const trimmed = stored?.trim();
		return trimmed ? trimmed : undefined;
	}

	async save(rawKey: string): Promise<void> {
		const key = rawKey.trim();
		if (key.length === 0) {
			throw new AppError({
				code: 'CONFIG_INVALID',
				message: 'API key is empty.',
				hint: 'Create an API key in ctt-web and paste it here.',
			});
		}
		await this.secrets.store(API_KEY_SECRET_KEY, key);
	}

	async clear(): Promise<void> {
		await this.secrets.delete(API_KEY_SECRET_KEY);
	}
}

/**
 * Display-only prefix matching the JetBrains plugin (`API_KEY_PREFIX_LENGTH = 12`).
 * This is not the server `keyPrefix` field (which is 14 chars: `cttak_` + 8 URL-safe Base64 chars).
 */
export function displayApiKeyPrefix(key: string): string {
	return key.trim().slice(0, 12);
}
