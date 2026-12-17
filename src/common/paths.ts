import * as os from 'os';
import * as path from 'path';

export interface PathEnvironment {
	readonly platform: NodeJS.Platform;
	readonly homeDir: string;
	readonly appDataDir?: string;
}

const APP_DIR_NAME = 'code-time-tracker';
const DATABASE_FILE_NAME = 'coding_data.db';

/**
 * Resolves the shared SQLite database path using the same rules as the JetBrains plugin
 * (`PathUtils.kt`). Both IDEs must open the same file because the plugin owns its schema.
 */
export function resolveDatabasePath(environment: PathEnvironment): string {
	if (environment.platform === 'win32') {
		const base = environment.appDataDir ?? path.win32.join(environment.homeDir, 'AppData', 'Roaming');
		return path.win32.join(base, APP_DIR_NAME, DATABASE_FILE_NAME);
	}
	if (environment.platform === 'darwin' || environment.platform === 'linux') {
		return path.posix.join(environment.homeDir, '.config', APP_DIR_NAME, DATABASE_FILE_NAME);
	}
	return path.posix.join(environment.homeDir, `.${APP_DIR_NAME}`, DATABASE_FILE_NAME);
}

/** Resolves the shared database path for the current platform and user. */
export function currentDatabasePath(): string {
	return resolveDatabasePath({
		platform: process.platform,
		homeDir: os.homedir(),
		appDataDir: process.env.APPDATA,
	});
}
