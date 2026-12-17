import { AppError } from '../common/errors';

export type SchemaColumnType = 'TEXT' | 'INTEGER';

export interface ColumnContract {
	readonly name: string;
	readonly type: SchemaColumnType;
}

export interface TableContract {
	readonly name: string;
	readonly columns: readonly ColumnContract[];
}

/**
 * Read-only mirror of `../code-time-tracker/.../MigrationManager.kt`.
 * The JetBrains plugin owns the schema; this extension only verifies it.
 */
export const REQUIRED_TABLES: readonly TableContract[] = [
	{
		name: 'coding_sessions',
		columns: [
			{ name: 'id', type: 'INTEGER' },
			{ name: 'session_uuid', type: 'TEXT' },
			{ name: 'user_id', type: 'TEXT' },
			{ name: 'project_name', type: 'TEXT' },
			{ name: 'language', type: 'TEXT' },
			{ name: 'platform', type: 'TEXT' },
			{ name: 'ide_name', type: 'TEXT' },
			{ name: 'ide_version', type: 'TEXT' },
			{ name: 'start_time', type: 'TEXT' },
			{ name: 'end_time', type: 'TEXT' },
			{ name: 'last_modified', type: 'TEXT' },
			{ name: 'is_deleted', type: 'INTEGER' },
			{ name: 'is_synced', type: 'INTEGER' },
			{ name: 'synced_at', type: 'TEXT' },
			{ name: 'sync_version', type: 'INTEGER' },
			{ name: 'owner_user_id', type: 'TEXT' },
		],
	},
	{
		name: 'app_user',
		columns: [
			{ name: 'user_id', type: 'TEXT' },
			{ name: 'created_at', type: 'TEXT' },
		],
	},
	{
		name: 'sync_cursor',
		columns: [
			{ name: 'user_id', type: 'TEXT' },
			{ name: 'device_id', type: 'TEXT' },
			{ name: 'last_pulled_change_id', type: 'INTEGER' },
			{ name: 'last_push_at', type: 'TEXT' },
			{ name: 'last_sync_at', type: 'TEXT' },
			{ name: 'updated_at', type: 'TEXT' },
		],
	},
];

/** Missing indexes degrade query performance but not correctness (the plugin treats them as non-fatal). */
export const RECOMMENDED_INDEXES: readonly string[] = [
	'idx_session_uuid',
	'idx_sessions_time_range',
	'idx_sessions_min_time',
	'idx_sessions_sync_state',
];

export interface ObservedColumn {
	readonly name: string;
	readonly type: string;
}

export interface ColumnMismatch {
	readonly table: string;
	readonly column: string;
	readonly expected: SchemaColumnType;
	readonly actual: string;
}

export interface SchemaCheckResult {
	readonly ok: boolean;
	readonly missingTables: readonly string[];
	readonly missingColumns: readonly { readonly table: string; readonly columns: readonly string[] }[];
	readonly incompatibleColumns: readonly ColumnMismatch[];
	readonly missingIndexes: readonly string[];
}

function isTypeCompatible(actual: string, expected: SchemaColumnType): boolean {
	const normalized = actual.trim().toUpperCase();
	return expected === 'TEXT' ? normalized.includes('TEXT') || normalized.includes('CHAR') : normalized.includes('INT');
}

/**
 * Compares an observed schema (table name -> columns) against the plugin contract.
 * Extra tables and columns are accepted for forward compatibility.
 */
export function checkSchema(
	observedTables: ReadonlyMap<string, readonly ObservedColumn[]>,
	observedIndexes: readonly string[],
): SchemaCheckResult {
	const missingTables: string[] = [];
	const missingColumns: { table: string; columns: string[] }[] = [];
	const incompatibleColumns: ColumnMismatch[] = [];

	for (const table of REQUIRED_TABLES) {
		const observed = observedTables.get(table.name);
		if (!observed) {
			missingTables.push(table.name);
			continue;
		}
		const byName = new Map(observed.map((column) => [column.name, column]));
		const missing: string[] = [];
		for (const requiredColumn of table.columns) {
			const found = byName.get(requiredColumn.name);
			if (!found) {
				missing.push(requiredColumn.name);
				continue;
			}
			if (!isTypeCompatible(found.type, requiredColumn.type)) {
				incompatibleColumns.push({
					table: table.name,
					column: requiredColumn.name,
					expected: requiredColumn.type,
					actual: found.type,
				});
			}
		}
		if (missing.length > 0) {
			missingColumns.push({ table: table.name, columns: missing });
		}
	}

	const indexSet = new Set(observedIndexes);
	const missingIndexes = RECOMMENDED_INDEXES.filter((name) => !indexSet.has(name));

	const ok = missingTables.length === 0 && missingColumns.length === 0 && incompatibleColumns.length === 0;
	return { ok, missingTables, missingColumns, incompatibleColumns, missingIndexes };
}

/** Returns the actionable error for an incompatible schema, or `undefined` when it is usable. */
export function schemaFailureError(result: SchemaCheckResult): AppError | undefined {
	if (result.ok) {
		return undefined;
	}
	const details: string[] = [];
	if (result.missingTables.length > 0) {
		details.push(`missing tables: ${result.missingTables.join(', ')}`);
	}
	for (const entry of result.missingColumns) {
		details.push(`missing columns in ${entry.table}: ${entry.columns.join(', ')}`);
	}
	for (const entry of result.incompatibleColumns) {
		details.push(`${entry.table}.${entry.column} expected ${entry.expected} but found ${entry.actual}`);
	}
	return new AppError({
		code: 'DATABASE_SCHEMA_UNSUPPORTED',
		message: `Shared database schema is not compatible (${details.join('; ')}).`,
		hint: 'Update the Code Time Tracker plugin in your JetBrains IDE to the latest version, then reload this window. This extension never modifies the shared schema.',
	});
}
