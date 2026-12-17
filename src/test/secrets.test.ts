import * as assert from 'assert';
import { AppError } from '../common/errors';
import { API_KEY_SECRET_KEY, ApiKeyStore, displayApiKeyPrefix, type SecretStorageLike } from '../common/secrets';

class MemorySecrets implements SecretStorageLike {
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

suite('API key secret store', () => {
	test('should save, read and clear the key only under the secret key', async () => {
		const secrets = new MemorySecrets();
		const store = new ApiKeyStore(secrets);
		assert.strictEqual(await store.get(), undefined);

		await store.save('  sample-key-material-123456  ');
		assert.strictEqual(await store.get(), 'sample-key-material-123456');
		assert.deepStrictEqual([...secrets.values.keys()], [API_KEY_SECRET_KEY]);

		await store.clear();
		assert.strictEqual(await store.get(), undefined);
		assert.strictEqual(secrets.values.size, 0);
	});

	test('should reject an empty key with an actionable AppError and leave storage untouched', async () => {
		const secrets = new MemorySecrets();
		const store = new ApiKeyStore(secrets);
		await assert.rejects(
			() => store.save('   '),
			(error: unknown) => error instanceof AppError && error.code === 'CONFIG_INVALID' && Boolean(error.hint),
		);
		assert.strictEqual(secrets.values.size, 0);
	});

	test('should display only the first 12 characters as the display prefix', () => {
		assert.strictEqual(displayApiKeyPrefix('  sample-key-material-123456  '), 'sample-key-m');
		const serverPrefix = ['cttak', 'ab-_cd12'].join('_');
		assert.strictEqual(serverPrefix.length, 14);
		assert.strictEqual(displayApiKeyPrefix(serverPrefix + '_rest'), 'cttak_ab-_cd');
	});
});
