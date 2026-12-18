import { realpathSync } from 'fs';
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

/**
 * Resolves symlinks and missing tail segments so paths can be compared for identity.
 * The existing ancestor is resolved with `realpathSync` without lexically collapsing `..`
 * first, so symlink-plus-parent aliases keep kernel semantics. If no ancestor can be
 * resolved, the unresolved absolute path is returned; callers must also check file
 * identity where a write target already exists.
 */
export function canonicalizePathForComparison(target: string): string {
	const resolved = path.isAbsolute(target) ? target : path.resolve(target);
	let current = resolved.length > 1 ? resolved.replace(/[\\/]+$/u, '') : resolved;
	if (current.length === 0) {
		current = resolved;
	}
	const suffix: string[] = [];
	while (true) {
		try {
			const real = realpathSync.native(current);
			return suffix.length === 0 ? real : path.join(real, ...suffix.reverse());
		} catch {
			const parent = path.dirname(current);
			if (parent === current) {
				return resolved;
			}
			suffix.push(path.basename(current));
			current = parent;
		}
	}
}

/** True when two canonicalized paths refer to the same entry on this platform's default FS semantics. */
export function pathsEqualForComparison(left: string, right: string): boolean {
	const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
	const a = caseInsensitive ? left.toLowerCase() : left;
	const b = caseInsensitive ? right.toLowerCase() : right;
	return a === b;
}
