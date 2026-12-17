import * as assert from 'assert';
import { redactSecrets } from '../common/redact';

suite('Log redaction', () => {
	test('should mask cttak API keys but keep surrounding text', () => {
		const syntheticKey = ['cttak', 'abcdef12', 'fullsecretpart'].join('_');
		assert.strictEqual(
			redactSecrets(`Bearer token failed: ${syntheticKey} rejected`),
			'Bearer *** failed: cttak_*** rejected',
		);
	});

	test('should mask Authorization, Cookie and API key headers', () => {
		assert.strictEqual(redactSecrets('Authorization: Bearer abc.def-123'), 'Authorization: ***');
		assert.strictEqual(redactSecrets('header Authorization=Basic abc123xyz'), 'header Authorization=***');
		const bearer = ['Bearer', 'opaque-token-value'].join(' ');
		assert.strictEqual(redactSecrets('retry with ' + bearer), 'retry with Bearer ***');
		assert.strictEqual(redactSecrets('Cookie: session=abc123def456'), 'Cookie: ***');
		assert.strictEqual(
			redactSecrets('Cookie: session=abc123def456; prefs=leakme; extra=ok'),
			'Cookie: ***',
		);
		assert.strictEqual(redactSecrets('Set-Cookie: session=abc123def456; Path=/; HttpOnly'), 'Set-Cookie: ***');
		assert.strictEqual(redactSecrets('X-Api-Key: abcdef123456'), 'X-Api-Key: ***');
		assert.strictEqual(
			redactSecrets('{"Cookie":"session=abc123def456; prefs=leakme"}'),
			'{"Cookie":***}',
		);
		assert.strictEqual(
			redactSecrets('{"Proxy-Authorization":"opaque-secret"}'),
			'{"Proxy-Authorization":***}',
		);
	});

	test('should mask email local parts while keeping the domain', () => {
		const email = ['dev', 'example.com'].join('@');
		assert.strictEqual(redactSecrets(`user ${email} failed`), 'user d***@example.com failed');
	});

	test('should mask secrets in query strings and JSON fields', () => {
		assert.strictEqual(redactSecrets('GET /api?token=ruececdchr812&page=2'), 'GET /api?token=***&page=2');
		assert.strictEqual(redactSecrets('{"apiKey":"raw-secret","ok":true}'), '{"apiKey":"***","ok":true}');
		const syntheticKey = ['cttak', 'abcdef12', 'fullsecretpart'].join('_');
		assert.strictEqual(redactSecrets(`{"rawKey":"${syntheticKey}"}`), '{"rawKey":"***"}');
		assert.strictEqual(redactSecrets('passwd=plainvalue456 user=dev'), 'passwd=*** user=dev');
		assert.strictEqual(redactSecrets('auth=hunter2 user=dev'), 'auth=*** user=dev');
	});

	test('should mask URL userinfo and user home directory paths', () => {
		const userinfo = ['alice', 'secret123'].join(':');
		assert.strictEqual(
			redactSecrets(`https://${userinfo}@example.test/ctt-server`),
			'https://***@example.test/ctt-server',
		);
		const unixHome = ['', 'Users', 'alice', '.config', 'code-time-tracker', 'coding_data.db'].join('/');
		assert.strictEqual(
			redactSecrets(unixHome),
			'/Users/***/.config/code-time-tracker/coding_data.db',
		);
		const windowsHome = ['C:', 'Users', 'alice', 'AppData', 'Roaming', 'code-time-tracker', 'coding_data.db'].join(
			'\\',
		);
		assert.strictEqual(
			redactSecrets(windowsHome),
			'C:\\Users\\***\\AppData\\Roaming\\code-time-tracker\\coding_data.db',
		);
	});

	test('should preserve server trace ids and ordinary numbers', () => {
		assert.strictEqual(
			redactSecrets('traceId=0123456789abcdef0123456789abcdef http=429'),
			'traceId=0123456789abcdef0123456789abcdef http=429',
		);
	});
});
