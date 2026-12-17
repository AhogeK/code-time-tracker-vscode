import * as assert from 'assert';
import { canonicalizeServerUrl } from '../sync/server-url';

suite('Server URL canonicalization', () => {
	test('should accept https URLs with a context path and strip trailing slashes', () => {
		const result = canonicalizeServerUrl('  https://ctt.example.test/ctt-server///  ');
		assert.strictEqual(result.ok, true);
		if (result.ok) {
			assert.strictEqual(result.value.baseUrl, 'https://ctt.example.test/ctt-server');
			assert.strictEqual(result.value.origin, 'https://ctt.example.test');
			assert.strictEqual(result.value.isLoopback, false);
		}
	});

	test('should allow plain http only on loopback hosts', () => {
		const loopback = canonicalizeServerUrl('http://localhost:8080/ctt-server');
		assert.strictEqual(loopback.ok, true);
		if (loopback.ok) {
			assert.strictEqual(loopback.value.isLoopback, true);
		}
		const remote = canonicalizeServerUrl('http://ctt.example.test/ctt-server');
		assert.strictEqual(remote.ok, false);
		if (!remote.ok) {
			assert.match(remote.reason, /https/);
		}
	});

	test('should reject empty, malformed and credential-bearing URLs', () => {
		assert.strictEqual(canonicalizeServerUrl('   ').ok, false);
		assert.strictEqual(canonicalizeServerUrl('not a url').ok, false);
		assert.strictEqual(canonicalizeServerUrl('ftp://ctt.example.test').ok, false);
		const userinfo = ['user', 'secret123'].join(':');
		assert.strictEqual(canonicalizeServerUrl(`https://${userinfo}@ctt.example.test/ctt-server`).ok, false);
		const query = canonicalizeServerUrl('https://ctt.example.test/ctt-server?token=abc');
		assert.strictEqual(query.ok, false);
		if (!query.ok) {
			assert.match(query.reason, /query|fragment/);
		}
		const bareQuery = canonicalizeServerUrl('https://ctt.example.test/ctt-server?');
		assert.strictEqual(bareQuery.ok, false);
		if (!bareQuery.ok) {
			assert.match(bareQuery.reason, /query|fragment/);
		}
		const fragment = canonicalizeServerUrl('https://ctt.example.test/ctt-server#');
		assert.strictEqual(fragment.ok, false);
		if (!fragment.ok) {
			assert.match(fragment.reason, /query|fragment/);
		}
	});
});
