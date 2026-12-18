import * as assert from 'assert';
import * as vscode from 'vscode';
import { currentDatabasePath } from '../common/paths';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
	isSeparateFromSharedDatabase,
	isTrackingActive,
	refreshStatisticsSurfaces,
	resolveDatabasePathForMode,
	selectedDatabasePath,
} from '../extension';

const SHOW_LOG_COMMAND = 'code-time-tracker-vscode.showLog';

suite('Extension Test Suite', () => {
	test('should register and execute the showLog command when the extension activates', async () => {
		await vscode.commands.executeCommand(SHOW_LOG_COMMAND);
		const commands = await vscode.commands.getCommands(true);
		assert.ok(commands.includes(SHOW_LOG_COMMAND));
	});

	test('should register all contributed commands in the test host', async () => {
		const commands = await vscode.commands.getCommands(true);
		for (const command of [
			'code-time-tracker-vscode.showLog',
			'code-time-tracker-vscode.showStatistics',
			'code-time-tracker-vscode.refreshStatistics',
			'code-time-tracker-vscode.openSettings',
			'code-time-tracker-vscode.statusBarMenu',
			'code-time-tracker-vscode.exportData',
			'code-time-tracker-vscode.importData',
			'code-time-tracker-vscode.bindApiKey',
			'code-time-tracker-vscode.testConnection',
			'code-time-tracker-vscode.unbindApiKey',
			'code-time-tracker-vscode.syncNow',
			'code-time-tracker-vscode.showSyncStatus',
			'code-time-tracker-vscode.copyDiagnostics',
		]) {
			assert.ok(commands.includes(command), command);
		}
	});

	test('should copy disabled-storage diagnostics in the test host', async () => {
		await vscode.commands.executeCommand('code-time-tracker-vscode.copyDiagnostics');
		const text = await vscode.env.clipboard.readText();
		assert.ok(text.includes('Code Time Tracker Diagnostics'));
		assert.ok(text.includes('Storage: disabled'));
		assert.ok(!text.includes('cttak_'));
	});

	test('should resolve the showSyncStatus command in the test host', async () => {
		await vscode.commands.executeCommand('code-time-tracker-vscode.showSyncStatus');
	});

	test('should refresh the status bar and any open panel through the shared refresh path', async () => {
		let statusRefreshes = 0;
		let panelRefreshes = 0;
		let disabled = 0;
		const failure = await refreshStatisticsSurfaces(
			{
				refresh: async () => {
					statusRefreshes += 1;
					return undefined;
				},
			},
			{
				refresh: () => {
					panelRefreshes += 1;
				},
			},
			() => {
				disabled += 1;
			},
		);
		assert.strictEqual(failure, undefined);
		assert.strictEqual(statusRefreshes, 1);
		assert.strictEqual(panelRefreshes, 1);
		assert.strictEqual(disabled, 0);

		await refreshStatisticsSurfaces(undefined, undefined, () => {
			disabled += 1;
		});
		assert.strictEqual(disabled, 1);
	});

	test('should not start tracking in the test mode without a dedicated test database', () => {
		assert.strictEqual(isTrackingActive(), false);
		assert.strictEqual(selectedDatabasePath(), undefined);
	});

	test('should never use an environment override in production', () => {
		const resolved = resolveDatabasePathForMode(vscode.ExtensionMode.Production, {
			CTT_TEST_DATABASE_PATH: '/tmp/should-not-be-used.db',
			CTT_DATABASE_PATH: '/tmp/should-not-be-used-either.db',
		});
		assert.strictEqual(resolved, currentDatabasePath());
	});

	test('should refuse a test database that points at the shared database', () => {
		assert.strictEqual(
			resolveDatabasePathForMode(vscode.ExtensionMode.Test, { CTT_TEST_DATABASE_PATH: currentDatabasePath() }),
			undefined,
		);
		assert.strictEqual(resolveDatabasePathForMode(vscode.ExtensionMode.Test, {}), undefined);
		assert.strictEqual(
			resolveDatabasePathForMode(vscode.ExtensionMode.Test, { CTT_TEST_DATABASE_PATH: '   ' }),
			undefined,
		);
	});

	test('should refuse a test database that resolves to the shared database', () => {
		const shared = currentDatabasePath();
		assert.strictEqual(isSeparateFromSharedDatabase(shared), false);
		assert.strictEqual(isSeparateFromSharedDatabase(path.join(path.dirname(shared), 'unused', '..', 'coding_data.db')), false);
		assert.strictEqual(isSeparateFromSharedDatabase('/tmp/ctt-test.db'), true);
	});

	test('should detect a symlinked parent directory for a not-yet-existing database file', () => {
		const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ctt-parent-guard-'));
		try {
			const realDirectory = path.join(directory, 'real');
			const linkDirectory = path.join(directory, 'link');
			fs.mkdirSync(realDirectory);
			fs.symlinkSync(realDirectory, linkDirectory);
			const shared = path.join(realDirectory, 'coding_data.db');
			const viaLink = path.join(linkDirectory, 'coding_data.db');
			assert.strictEqual(isSeparateFromSharedDatabase(viaLink, shared), false);
			const otherDirectory = path.join(directory, 'other');
			fs.mkdirSync(otherDirectory);
			assert.strictEqual(isSeparateFromSharedDatabase(path.join(otherDirectory, 'coding_data.db'), shared), true);
		} finally {
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test('should treat symlink-dotdot aliases and platform case variants as the same path', () => {
		const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ctt-alias-guard-'));
		try {
			const base = path.join(directory, 'base');
			const tracked = path.join(base, 'tracked');
			const nested = path.join(tracked, 'nested');
			fs.mkdirSync(nested, { recursive: true });
			const shared = path.join(tracked, 'coding_data.db');
			fs.writeFileSync(shared, '');
			const link = path.join(base, 'link');
			fs.symlinkSync(nested, link);
			const alias = `${link}${path.sep}..${path.sep}coding_data.db`;
			assert.strictEqual(isSeparateFromSharedDatabase(alias, shared), false);
			if (process.platform === 'darwin' || process.platform === 'win32') {
				assert.strictEqual(isSeparateFromSharedDatabase(shared.toUpperCase(), shared), false);
			}
		} finally {
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test('should detect a symlink that points at the shared database', () => {
		const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ctt-path-guard-'));
		try {
			const shared = path.join(directory, 'shared.db');
			const link = path.join(directory, 'link.db');
			fs.writeFileSync(shared, '');
			fs.symlinkSync(shared, link);
			assert.strictEqual(isSeparateFromSharedDatabase(link, shared), false);
			assert.strictEqual(isSeparateFromSharedDatabase(path.join(directory, 'other.db'), shared), true);
		} finally {
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test('should accept an isolated test database', () => {
		assert.strictEqual(
			resolveDatabasePathForMode(vscode.ExtensionMode.Test, { CTT_TEST_DATABASE_PATH: '/tmp/ctt-test.db' }),
			'/tmp/ctt-test.db',
		);
	});

	test('should let a development host point at another database', () => {
		assert.strictEqual(
			resolveDatabasePathForMode(vscode.ExtensionMode.Development, { CTT_DATABASE_PATH: '/tmp/ctt-dev.db' }),
			'/tmp/ctt-dev.db',
		);
		assert.strictEqual(
			resolveDatabasePathForMode(vscode.ExtensionMode.Development, {}),
			currentDatabasePath(),
		);
	});
});
