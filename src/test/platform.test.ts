import * as assert from 'assert';
import { mapPlatform } from '../common/platform';

suite('Platform mapping', () => {
	test('should map supported platforms to user-facing names', () => {
		assert.strictEqual(mapPlatform('darwin'), 'macOS');
		assert.strictEqual(mapPlatform('win32'), 'Windows');
		assert.strictEqual(mapPlatform('linux'), 'Linux');
		assert.strictEqual(mapPlatform('freebsd'), 'freebsd');
	});
});
