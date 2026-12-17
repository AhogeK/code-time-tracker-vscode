import * as assert from 'assert';
import * as path from 'path';
import { resolveDatabasePath } from '../common/paths';

const POSIX_HOME = ['', 'home', 'tester'].join('/');
const WINDOWS_HOME = path.win32.join('C:', 'Users', 'tester');
const WINDOWS_ROAMING = path.win32.join(WINDOWS_HOME, 'AppData', 'Roaming');

suite('Shared database path', () => {
	test('should resolve ~/.config path on macOS and Linux when platform is posix', () => {
		assert.strictEqual(
			resolveDatabasePath({ platform: 'darwin', homeDir: POSIX_HOME }),
			`${POSIX_HOME}/.config/code-time-tracker/coding_data.db`,
		);
		assert.strictEqual(
			resolveDatabasePath({ platform: 'linux', homeDir: POSIX_HOME }),
			`${POSIX_HOME}/.config/code-time-tracker/coding_data.db`,
		);
	});

	test('should resolve APPDATA path on Windows when APPDATA is set', () => {
		assert.strictEqual(
			resolveDatabasePath({
				platform: 'win32',
				homeDir: WINDOWS_HOME,
				appDataDir: path.win32.join('D:', 'Roaming'),
			}),
			path.win32.join('D:', 'Roaming', 'code-time-tracker', 'coding_data.db'),
		);
	});

	test('should fall back to Roaming under the home directory on Windows when APPDATA is missing', () => {
		assert.strictEqual(
			resolveDatabasePath({ platform: 'win32', homeDir: WINDOWS_HOME }),
			path.win32.join(WINDOWS_ROAMING, 'code-time-tracker', 'coding_data.db'),
		);
	});

	test('should fall back to a dot directory on unknown platforms', () => {
		assert.strictEqual(
			resolveDatabasePath({ platform: 'aix', homeDir: POSIX_HOME }),
			`${POSIX_HOME}/.code-time-tracker/coding_data.db`,
		);
	});
});
