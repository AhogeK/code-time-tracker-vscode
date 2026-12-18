import * as assert from 'assert';
import type { CodingSessionRecord } from '../storage/models';
import { formatLocalDateTime } from '../storage/time';
import { instantToLocalDateTime, localDateTimeToInstant, toSyncSessionPayload } from '../sync/mapper';

const SESSION_UUID = '22222222-2222-4222-8222-222222222222';

function sessionRecord(overrides: Partial<CodingSessionRecord> = {}): CodingSessionRecord {
	return {
		sessionUuid: SESSION_UUID,
		userId: 'legacy-installation',
		projectName: 'demo',
		language: 'typescript',
		platform: 'darwin',
		ideName: 'VSCode',
		ideVersion: '1.151.0',
		startTime: '2026-01-01T09:00:00',
		endTime: '2026-01-01T09:30:00',
		lastModified: '2026-01-01T09:31:00',
		isDeleted: false,
		isSynced: false,
		syncedAt: null,
		syncVersion: 2,
		ownerUserId: null,
		...overrides,
	};
}

suite('Sync mapper', () => {
	test('should convert local wall-clock timestamps to UTC instants', () => {
		assert.strictEqual(
			localDateTimeToInstant('2026-12-19T10:30:15'),
			new Date(2026, 11, 19, 10, 30, 15, 0).toISOString(),
		);
		assert.strictEqual(
			localDateTimeToInstant('2026-12-19T10:30:15.250'),
			new Date(2026, 11, 19, 10, 30, 15, 250).toISOString(),
		);
		assert.strictEqual(
			localDateTimeToInstant('2026-01-02T08:05'),
			new Date(2026, 0, 2, 8, 5, 0, 0).toISOString(),
		);
	});

	test('should reject malformed or impossible local timestamps', () => {
		for (const value of [
			'',
			'not-a-date',
			'2026-02-30T10:00:00',
			'2026-13-01T00:00:00',
			'2026-01-01T24:00:00',
			'2026-01-01T10:60:00',
			'2026-01-01 10:00:00',
		]) {
			assert.strictEqual(localDateTimeToInstant(value), undefined, value);
		}
	});

	test('should parse strict UTC instants with offsets and reject ambiguous shapes', () => {
		const epoch = Date.UTC(2026, 11, 19, 10, 30, 15);
		const expected = formatLocalDateTime(new Date(epoch));
		assert.strictEqual(instantToLocalDateTime('2026-12-19T10:30:15Z'), expected);
		assert.strictEqual(instantToLocalDateTime('2026-12-19T12:30:15+02:00'), expected);
		assert.strictEqual(instantToLocalDateTime('2026-12-19T05:30:15-05:00'), expected);
		assert.strictEqual(instantToLocalDateTime('2026-12-19T10:30:15.123456789Z'), expected);
		assert.strictEqual(instantToLocalDateTime('2024-02-29T10:00:00Z'), formatLocalDateTime(new Date(Date.UTC(2024, 1, 29, 10, 0, 0))));
		for (const value of [
			'2026-12-19T10:30:15',
			'2026-12-19T10:30:15z',
			'2026-12-19T10:30:15+02',
			'2026-12-19T10:30:15+24:00',
			'2026-12-19T10:30:15+00:60',
			'2026-02-29T10:00:00Z',
			'2026-13-01T10:00:00Z',
			'2026-12-19T24:00:00Z',
			'2026-12-19T10:60:00Z',
			'2026-12-19T10:30:60Z',
			'2026-12-19T10:30:15.1234567890Z',
			'2026-12-19',
			'',
		]) {
			assert.strictEqual(instantToLocalDateTime(value), undefined, value);
		}
	});

	test('should round-trip local wall-clock seconds through UTC instants', () => {
		const local = '2026-07-15T12:34:56';
		const instant = localDateTimeToInstant(local);
		assert.ok(instant !== undefined);
		assert.strictEqual(instantToLocalDateTime(instant), local);
	});

	test('should reject years below 100 instead of shifting them to 1900', () => {
		assert.strictEqual(localDateTimeToInstant('0050-01-01T00:00:00'), undefined);
		assert.strictEqual(instantToLocalDateTime('0050-01-01T00:00:00Z'), undefined);
		assert.strictEqual(instantToLocalDateTime('0050-01-01T00:00:00'), undefined);
	});

	test('should map valid session rows to push payloads without rewriting raw values', () => {
		const payload = toSyncSessionPayload(sessionRecord({
			projectName: 'demo-project',
			language: 'typescript',
			ideName: 'IntelliJ IDEA',
			ideVersion: '2026.1',
		}));
		assert.deepStrictEqual(payload, {
			sessionUuid: SESSION_UUID,
			projectName: 'demo-project',
			language: 'typescript',
			startTime: new Date(2026, 0, 1, 9, 0, 0).toISOString(),
			endTime: new Date(2026, 0, 1, 9, 30, 0).toISOString(),
			clientModifiedAt: new Date(2026, 0, 1, 9, 31, 0).toISOString(),
			clientVersion: 2,
			ideName: 'IntelliJ IDEA',
			ideVersion: '2026.1',
			deleted: false,
		});
	});

	test('should omit empty and over-long optional IDE fields and accept exact bounds', () => {
		const omitted = toSyncSessionPayload(sessionRecord({ ideName: '   ', ideVersion: null }));
		assert.ok(omitted !== undefined);
		assert.strictEqual('ideName' in omitted, false);
		assert.strictEqual('ideVersion' in omitted, false);

		const overLong = toSyncSessionPayload(sessionRecord({
			ideName: 'i'.repeat(101),
			ideVersion: 'v'.repeat(51),
		}));
		assert.ok(overLong !== undefined);
		assert.strictEqual('ideName' in overLong, false);
		assert.strictEqual('ideVersion' in overLong, false);

		const atBounds = toSyncSessionPayload(sessionRecord({
			projectName: 'p'.repeat(255),
			language: 'l'.repeat(50),
			ideName: 'i'.repeat(100),
			ideVersion: 'v'.repeat(50),
		}));
		assert.strictEqual(atBounds?.projectName.length, 255);
		assert.strictEqual(atBounds?.language.length, 50);
		assert.strictEqual(atBounds?.ideName?.length, 100);
		assert.strictEqual(atBounds?.ideVersion?.length, 50);
	});

	test('should validate raw padded string lengths and bound clientVersion', () => {
		const paddedProjectName = `${'p'.repeat(249)}     `;
		const paddedLanguage = `${'t'.repeat(45)}     `;
		const paddedIdeName = `${'i'.repeat(97)}   `;
		const paddedIdeVersion = `${'v'.repeat(48)}  `;
		const included = toSyncSessionPayload(sessionRecord({
			projectName: paddedProjectName,
			language: paddedLanguage,
			ideName: paddedIdeName,
			ideVersion: paddedIdeVersion,
		}));
		assert.strictEqual(included?.projectName, paddedProjectName);
		assert.strictEqual(included?.language, paddedLanguage);
		assert.strictEqual(included?.ideName, paddedIdeName);
		assert.strictEqual(included?.ideVersion, paddedIdeVersion);

		assert.strictEqual(
			toSyncSessionPayload(sessionRecord({ projectName: `${'p'.repeat(250)}      ` })),
			undefined,
		);
		assert.strictEqual(
			toSyncSessionPayload(sessionRecord({ language: `${'l'.repeat(45)}      ` })),
			undefined,
		);

		const overLongOptionals = toSyncSessionPayload(sessionRecord({
			ideName: `${'i'.repeat(99)}  `,
			ideVersion: `${'v'.repeat(48)}   `,
		}));
		assert.ok(overLongOptionals !== undefined);
		assert.strictEqual('ideName' in overLongOptionals, false);
		assert.strictEqual('ideVersion' in overLongOptionals, false);

		assert.strictEqual(toSyncSessionPayload(sessionRecord({ syncVersion: 2_147_483_647 }))?.clientVersion, 2_147_483_647);
		assert.strictEqual(toSyncSessionPayload(sessionRecord({ syncVersion: 2_147_483_648 })), undefined);
		assert.strictEqual(toSyncSessionPayload(sessionRecord({ syncVersion: 1.5 })), undefined);
	});

	test('should reject rows that violate identity, text, interval or timestamp bounds', () => {
		const invalidRows: CodingSessionRecord[] = [
			sessionRecord({ sessionUuid: 'not-a-uuid' }),
			sessionRecord({ projectName: '' }),
			sessionRecord({ projectName: '   ' }),
			sessionRecord({ projectName: 'p'.repeat(256) }),
			sessionRecord({ language: '' }),
			sessionRecord({ language: '   ' }),
			sessionRecord({ language: 'l'.repeat(51) }),
			sessionRecord({ startTime: '2026-01-01T09:00:00', endTime: '2026-01-01T09:00:00' }),
			sessionRecord({ startTime: '2026-01-01T10:00:00', endTime: '2026-01-01T09:30:00' }),
			sessionRecord({ startTime: '2026-02-30T09:00:00' }),
			sessionRecord({ endTime: 'bad' }),
			sessionRecord({ lastModified: 'bad' }),
			sessionRecord({ syncVersion: -1 }),
			sessionRecord({ syncVersion: 2_147_483_648 }),
		];
		for (const row of invalidRows) {
			assert.strictEqual(toSyncSessionPayload(row), undefined);
		}
	});
});
