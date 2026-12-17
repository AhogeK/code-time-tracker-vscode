import * as assert from 'assert';
import {
	REQUIRED_TABLES,
	RECOMMENDED_INDEXES,
	checkSchema,
	schemaFailureError,
	type ObservedColumn,
} from '../storage/schema-contract';

function completeSchema(): Map<string, readonly ObservedColumn[]> {
	return new Map(
		REQUIRED_TABLES.map((table) => [
			table.name,
			table.columns.map((column) => ({ name: column.name, type: column.type })),
		]),
	);
}

suite('Schema contract', () => {
	test('should pass when all required tables, columns and indexes are present', () => {
		const result = checkSchema(completeSchema(), RECOMMENDED_INDEXES);
		assert.strictEqual(result.ok, true);
		assert.strictEqual(schemaFailureError(result), undefined);
	});

	test('should tolerate extra tables and columns for forward compatibility', () => {
		const schema = completeSchema();
		const sessions = schema.get('coding_sessions');
		assert.ok(sessions);
		schema.set('coding_sessions', [...sessions, { name: 'future_column', type: 'TEXT' }]);
		schema.set('future_table', [{ name: 'id', type: 'INTEGER' }]);

		const result = checkSchema(schema, [...RECOMMENDED_INDEXES, 'idx_future']);
		assert.strictEqual(result.ok, true);
	});

	test('should report missing tables and skip column checks for them', () => {
		const schema = completeSchema();
		schema.delete('sync_cursor');
		const result = checkSchema(schema, RECOMMENDED_INDEXES);
		assert.strictEqual(result.ok, false);
		assert.deepStrictEqual(result.missingTables, ['sync_cursor']);
		assert.strictEqual(result.missingColumns.length, 0);
		const error = schemaFailureError(result);
		assert.ok(error);
		assert.strictEqual(error.code, 'DATABASE_SCHEMA_UNSUPPORTED');
		assert.match(error.message, /missing tables: sync_cursor/);
		assert.ok(error.hint);
	});

	test('should report missing required columns per table', () => {
		const schema = completeSchema();
		const sessions = schema.get('coding_sessions') ?? [];
		schema.set(
			'coding_sessions',
			sessions.filter((column) => column.name !== 'owner_user_id' && column.name !== 'ide_version'),
		);
		const result = checkSchema(schema, RECOMMENDED_INDEXES);
		assert.strictEqual(result.ok, false);
		assert.deepStrictEqual(result.missingColumns, [
			{ table: 'coding_sessions', columns: ['ide_version', 'owner_user_id'] },
		]);
	});

	test('should reject incompatible declared column types', () => {
		const schema = completeSchema();
		schema.set(
			'coding_sessions',
			(schema.get('coding_sessions') ?? []).map((column) =>
				column.name === 'is_deleted' ? { name: column.name, type: 'TEXT' } : column,
			),
		);
		const result = checkSchema(schema, RECOMMENDED_INDEXES);
		assert.strictEqual(result.ok, false);
		assert.deepStrictEqual(result.incompatibleColumns, [
			{ table: 'coding_sessions', column: 'is_deleted', expected: 'INTEGER', actual: 'TEXT' },
		]);
	});

	test('should report missing indexes as non-fatal warnings', () => {
		const result = checkSchema(completeSchema(), ['idx_session_uuid']);
		assert.strictEqual(result.ok, true);
		assert.deepStrictEqual(result.missingIndexes, [
			'idx_sessions_time_range',
			'idx_sessions_min_time',
			'idx_sessions_sync_state',
		]);
	});
});
