import * as assert from 'assert';
import { AppError } from '../common/errors';
import { DataTransferError } from '../import-export/errors';
import {
	EXPORT_VERSION,
	buildInclusiveDateRange,
	createExportData,
	isValidLocalDate,
	parseExportData,
	parseExportDataText,
	serializeExportData,
	toImportSessionInput,
	type ExportSession,
} from '../import-export/format';
import type { CodingSessionRecord } from '../storage/models';

const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';

function session(overrides: Partial<ExportSession> = {}): ExportSession {
	return {
		sessionUuid: UUID_A,
		userId: 'legacy-user',
		projectName: 'demo',
		language: 'typescript',
		platform: 'macOS',
		ideName: 'IntelliJ IDEA',
		startTime: '2026-01-01T09:00:00',
		endTime: '2026-01-01T10:00:00',
		lastModified: '2026-01-01T10:00:00',
		...overrides,
	};
}

function record(overrides: Partial<CodingSessionRecord> = {}): CodingSessionRecord {
	return {
		sessionUuid: UUID_A,
		userId: 'legacy-user',
		projectName: 'demo',
		language: 'plaintext',
		platform: 'Windows',
		ideName: 'IntelliJ IDEA',
		ideVersion: null,
		startTime: '2026-01-01T09:00:00',
		endTime: '2026-01-01T10:00:00',
		lastModified: '2026-01-01T10:00:00',
		isDeleted: false,
		isSynced: false,
		syncedAt: null,
		syncVersion: 0,
		ownerUserId: null,
		...overrides,
	};
}

function exportJson(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		exportVersion: EXPORT_VERSION,
		exportTime: '2026-01-01T12:00:00',
		totalSessions: 1,
		sessions: [session()],
		...overrides,
	};
}

function assertImportError(action: () => unknown): void {
	assert.throws(action, (error: unknown) => error instanceof DataTransferError && error.code === 'IMPORT_INVALID');
}

suite('Export format', () => {
	test('should map storage rows to the plugin shape and omit null ideVersion', () => {
		const data = createExportData(
			[
				record({ ideVersion: null }),
				record({
					sessionUuid: UUID_B,
					language: 'kotlin',
					ideVersion: '2026.1',
					startTime: '2026-01-01T11:00',
					endTime: '2026-01-01T11:30',
				}),
			],
			new Date(2026, 0, 1, 12, 34, 56),
		);
		assert.strictEqual(data.exportVersion, '1.0');
		assert.strictEqual(data.exportTime, '2026-01-01T12:34:56');
		assert.strictEqual(data.totalSessions, 2);
		assert.strictEqual(data.sessions[0].language, 'plaintext');
		assert.strictEqual('ideVersion' in data.sessions[0], false);
		assert.strictEqual(data.sessions[1].ideVersion, '2026.1');
		assert.strictEqual(data.sessions[0].startTime, '2026-01-01T09:00:00');
		const parsed = JSON.parse(serializeExportData(data)) as Record<string, unknown>;
		assert.strictEqual(parsed.exportVersion, '1.0');
		assert.strictEqual((parsed.sessions as Array<Record<string, unknown>>)[0].projectName, 'demo');
		assert.strictEqual('ownerUserId' in (parsed.sessions as Array<Record<string, unknown>>)[0], false);
	});

	test('should parse a plugin-shaped fixture with minute/fraction timestamps and omitted or null ideVersion', () => {
		const json = {
			exportVersion: '1.0',
			exportTime: '2026-01-01T12:00',
			totalSessions: 2,
			sessions: [
				session({
					sessionUuid: UUID_A,
					language: 'plaintext',
					startTime: '2026-01-01T09:00',
					endTime: '2026-01-01T10:00',
					lastModified: '2026-01-01T10:00',
				}),
				{
					...session({ sessionUuid: UUID_B, ideVersion: undefined }),
					ideVersion: null,
					startTime: '2026-01-02T09:00:00.900',
					endTime: '2026-01-02T09:00:01.100',
				},
			],
		};
		const parsed = parseExportData(json);
		assert.strictEqual(parsed.exportTime, '2026-01-01T12:00:00');
		assert.strictEqual(parsed.sessions[0].startTime, '2026-01-01T09:00:00');
		assert.strictEqual(parsed.sessions[1].startTime, '2026-01-02T09:00:00');
		assert.strictEqual(parsed.sessions[1].endTime, '2026-01-02T09:00:01');
		assert.strictEqual('ideVersion' in parsed.sessions[1], false);
		assert.strictEqual(parsed.sessions[0].language, 'plaintext');
		assert.deepStrictEqual(toImportSessionInput(parsed.sessions[1]), {
			sessionUuid: UUID_B,
			userId: 'legacy-user',
			projectName: 'demo',
			language: 'typescript',
			platform: 'macOS',
			ideName: 'IntelliJ IDEA',
			startTime: '2026-01-02T09:00:00',
			endTime: '2026-01-02T09:00:01',
			lastModified: '2026-01-01T10:00:00',
		});
	});

	test('should preserve UUID text verbatim', () => {
		const upper = UUID_A.toUpperCase();
		const parsed = parseExportData(exportJson({ sessions: [session({ sessionUuid: upper })] }));
		assert.strictEqual(parsed.sessions[0].sessionUuid, upper);
	});

	test('should strip a leading BOM and accept empty session lists', () => {
		const text = `\uFEFF${JSON.stringify(exportJson({ totalSessions: 0, sessions: [] }))}`;
		const parsed = parseExportDataText(text);
		assert.strictEqual(parsed.totalSessions, 0);
		assert.deepStrictEqual(parsed.sessions, []);
	});

	test('should reject malformed JSON without leaking its content', () => {
		const malformed = '{"exportVersion":"1.0","secret":"sensitive-value"';
		assert.throws(
			() => parseExportDataText(malformed),
			(error: unknown) =>
				error instanceof DataTransferError &&
				error.code === 'IMPORT_INVALID' &&
				error.message === 'The selected file is not valid JSON.' &&
				!error.message.includes('sensitive-value'),
		);
	});

	test('should reject unsupported versions, root shape and extra/prototype keys', () => {
		assertImportError(() => parseExportData(exportJson({ exportVersion: '2.0' })));
		assertImportError(() => parseExportData(exportJson({ exportVersion: 1 })));
		assertImportError(() => parseExportData([]));
		assertImportError(() => parseExportData({ ...exportJson(), extra: true }));
		assertImportError(() => parseExportData(JSON.parse('{"__proto__":{"polluted":true}}')));
		assertImportError(() =>
			parseExportData(exportJson({ sessions: [{ ...session(), extra: 'nope' }] })),
		);
		assertImportError(() =>
			parseExportData(exportJson({ sessions: [JSON.parse(`{"__proto__":{"x":1}}`)] })),
		);
	});

	test('should reject invalid counts, session arrays and row limits', () => {
		assertImportError(() => parseExportData(exportJson({ totalSessions: 2 })));
		assertImportError(() => parseExportData(exportJson({ totalSessions: -1 })));
		assertImportError(() => parseExportData(exportJson({ totalSessions: 1.5 })));
		assertImportError(() => parseExportData(exportJson({ sessions: 'nope' })));
		assertImportError(() => parseExportData(exportJson({ exportTime: 'not-a-time' })));
		assert.throws(
			() =>
				parseExportData(
					exportJson({
						totalSessions: 2,
						sessions: [session(), session({ sessionUuid: UUID_B })],
					}),
					{ maxSessions: 1 },
				),
			(error: unknown) =>
				error instanceof DataTransferError &&
				error.message === 'The export contains too many sessions (maximum 1).',
		);
	});

	test('should reject prototype/constructor own keys even when all other fields are valid', () => {
		const rootWithProto = JSON.parse(
			`{"exportVersion":"1.0","exportTime":"2026-01-01T12:00:00","totalSessions":1,"sessions":[${JSON.stringify(session())}],"__proto__":{"polluted":true}}`,
		);
		assertImportError(() => parseExportData(rootWithProto));
		const rootWithConstructor = JSON.parse(
			`{"exportVersion":"1.0","exportTime":"2026-01-01T12:00:00","totalSessions":1,"sessions":[${JSON.stringify(session())}],"constructor":{"x":1}}`,
		);
		assertImportError(() => parseExportData(rootWithConstructor));
		const rowWithProto = JSON.parse(
			`{"exportVersion":"1.0","exportTime":"2026-01-01T12:00:00","totalSessions":1,"sessions":[${JSON.stringify(session()).slice(0, -1)},"__proto__":{"polluted":true}}]}`,
		);
		assertImportError(() => parseExportData(rowWithProto));
	});

	test('should reject malformed rows with row-indexed safe messages', () => {
		const cases: Array<[Partial<ExportSession>, RegExp]> = [
			[{ sessionUuid: 'not-a-uuid' }, /row 1: sessionUuid is invalid/],
			[{ userId: '   ' }, /row 1: userId is invalid/],
			[{ userId: 'x'.repeat(256) }, /row 1: userId is invalid/],
			[{ projectName: 'x'.repeat(256) }, /row 1: projectName is invalid/],
			[{ language: 'x'.repeat(51) }, /row 1: language is invalid/],
			[{ platform: 'x'.repeat(51) }, /row 1: platform is invalid/],
			[{ ideName: 'x'.repeat(101) }, /row 1: ideName is invalid/],
			[{ ideVersion: 'x'.repeat(51) }, /row 1: ideVersion is invalid/],
			[{ startTime: '2026-02-30T10:00:00' }, /row 1: startTime is invalid/],
			[{ startTime: '2026-01-01T10:00:00', endTime: '2026-01-01T10:00:00' }, /endTime must be after startTime/],
			[{ lastModified: 'bad' }, /row 1: lastModified is invalid/],
		];
		for (const [override, pattern] of cases) {
			assert.throws(
				() => parseExportData(exportJson({ sessions: [session(override)] })),
				(error: unknown) =>
					error instanceof DataTransferError &&
					error.code === 'IMPORT_INVALID' &&
					pattern.test(error.message),
			);
		}
	});

	test('should accept null optional ideVersion and reject wrong field types', () => {
		const withNull = parseExportData(exportJson({ sessions: [session({ ideVersion: null as unknown as string })] }));
		assert.strictEqual('ideVersion' in withNull.sessions[0], false);
		const badSession = { ...session(), ideVersion: 42 };
		assertImportError(() => parseExportData(exportJson({ sessions: [badSession] })));
		assertImportError(() => parseExportData(exportJson({ sessions: [null] })));
	});

	test('should reject export rows that cannot round-trip through import bounds', () => {
		assert.throws(
			() => createExportData([record({ userId: '   ' })]),
			(error: unknown) => error instanceof DataTransferError && error.code === 'EXPORT_FAILED',
		);
		assert.throws(
			() => createExportData([record({ projectName: 'x'.repeat(256) })]),
			(error: unknown) => error instanceof DataTransferError && error.code === 'EXPORT_FAILED',
		);
		assert.throws(
			() => createExportData([record({ endTime: '2026-01-01T09:00:00' })]),
			(error: unknown) => error instanceof DataTransferError && error.code === 'EXPORT_FAILED',
		);
		assert.throws(
			() => createExportData([record()], new Date(Number.NaN)),
			(error: unknown) => error instanceof DataTransferError && error.code === 'EXPORT_FAILED',
		);
	});

	test('should compute inclusive civil date ranges without local timezone state', () => {
		assert.strictEqual(isValidLocalDate('2024-02-29'), true);
		assert.strictEqual(isValidLocalDate('2023-02-29'), false);
		assert.strictEqual(isValidLocalDate('0100-02-28'), true);
		assert.strictEqual(isValidLocalDate('0099-12-31'), false);
		assert.strictEqual(isValidLocalDate('2026-13-01'), false);
		assert.strictEqual(isValidLocalDate('2026-00-01'), false);
		assert.deepStrictEqual(buildInclusiveDateRange('2024-02-29', '2024-02-29'), {
			startTime: '2024-02-29T00:00:00',
			endTime: '2024-03-01T00:00:00',
		});
		assert.deepStrictEqual(buildInclusiveDateRange('0100-02-28', '0100-02-28'), {
			startTime: '0100-02-28T00:00:00',
			endTime: '0100-03-01T00:00:00',
		});
		assert.deepStrictEqual(buildInclusiveDateRange('9999-12-30', '9999-12-30'), {
			startTime: '9999-12-30T00:00:00',
			endTime: '9999-12-31T00:00:00',
		});
		assert.strictEqual(buildInclusiveDateRange('9999-12-31', '9999-12-31'), null);
		assert.strictEqual(buildInclusiveDateRange('2024-03-01', '2024-02-29'), null);
		assert.strictEqual(buildInclusiveDateRange('bad', '2024-01-01'), null);
	});

	test('should preserve four-digit years 0100-0999 through parse, create and range', () => {
		const parsed = parseExportData(
			exportJson({
				exportTime: '0999-12-31T12:00:00',
				sessions: [
					session({
						startTime: '0100-02-28T09:00:00',
						endTime: '0100-02-28T10:00:00',
						lastModified: '0100-02-28T10:00:00',
					}),
				],
			}),
		);
		assert.strictEqual(parsed.exportTime, '0999-12-31T12:00:00');
		assert.strictEqual(parsed.sessions[0].startTime, '0100-02-28T09:00:00');
		const created = createExportData(
			[record({ startTime: '0100-02-28T09:00:00', endTime: '0100-02-28T10:00:00', lastModified: '0100-02-28T10:00:00' })],
			new Date(100, 1, 28, 12, 0, 0),
		);
		assert.strictEqual(created.exportTime, '0100-02-28T12:00:00');
		assert.strictEqual(created.sessions[0].startTime, '0100-02-28T09:00:00');
		assert.deepStrictEqual(buildInclusiveDateRange('0100-02-28', '0100-02-28'), {
			startTime: '0100-02-28T00:00:00',
			endTime: '0100-03-01T00:00:00',
		});
	});
});
