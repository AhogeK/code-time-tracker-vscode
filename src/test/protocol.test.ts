import * as assert from 'assert';
import type { StatsSnapshot } from '../stats/models';
import { normalizeProjectFilter, parseExtensionMessage, parseWebviewMessage } from '../webview/protocol';

function validSnapshot(): StatsSnapshot {
	const daily = (count: number, start: number) =>
		Array.from({ length: count }, (_, index) => {
			const date = new Date(Date.UTC(2024, 11, start + index));
			const pad = (value: number): string => String(value).padStart(2, '0');
			return {
				date: `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`,
				seconds: 0,
			};
		});
	return {
		summary: { today: 0, dailyAverage: 0, thisWeek: 0, thisMonth: 0, thisYear: 0, total: 0 },
		yearlyActivity: { daily: daily(366, 10), activeDays: 0, streaks: { current: 0, max: 0 } },
		recentActivity: { daily: daily(30, 342), totalSeconds: 0 },
		weekHour: { points: [], weekdayCounts: [] },
		hourly: {
			hours: Array.from({ length: 24 }, (_, hour) => ({ hour, averageSeconds: 0 })),
			activeDays: 0,
		},
		languages: [],
		projects: [],
		timeOfDay: [],
	};
}

suite('Webview protocol', () => {
	test('should accept only exact ready and refresh requests', () => {
		assert.deepStrictEqual(parseWebviewMessage({ type: 'ready' }), { type: 'ready' });
		assert.deepStrictEqual(parseWebviewMessage({ type: 'refresh' }), { type: 'refresh' });
		assert.strictEqual(parseWebviewMessage({ type: 'ready', extra: true }), null);
		assert.strictEqual(parseWebviewMessage({ type: 'unknown' }), null);
		assert.strictEqual(parseWebviewMessage({ type: 1 }), null);
		assert.strictEqual(parseWebviewMessage(null), null);
		assert.strictEqual(parseWebviewMessage(['ready']), null);
		const withProto = JSON.parse('{"type":"ready","__proto__":{"polluted":true}}') as unknown;
		assert.strictEqual(parseWebviewMessage(withProto), null);
	});

	test('should validate loading, snapshot and error extension messages strictly', () => {
		assert.deepStrictEqual(parseExtensionMessage({ type: 'loading' }), { type: 'loading' });
		assert.strictEqual(parseExtensionMessage({ type: 'loading', extra: 1 }), null);
		assert.deepStrictEqual(parseExtensionMessage({ type: 'theme' }), { type: 'theme' });
		assert.strictEqual(parseExtensionMessage({ type: 'theme', extra: 1 }), null);

		const snapshot = validSnapshot();
		const message = parseExtensionMessage({
			type: 'snapshot',
			snapshot,
			generatedAtMs: 1_767_225_600_000,
			projectName: null,
		});
		assert.ok(message !== null && message.type === 'snapshot');
		assert.notStrictEqual(message.snapshot, snapshot);
		assert.strictEqual(
			parseExtensionMessage({ type: 'snapshot', snapshot, generatedAtMs: -1, projectName: null }),
			null,
		);
		assert.strictEqual(
			parseExtensionMessage({ type: 'snapshot', snapshot, generatedAtMs: 1.5, projectName: null }),
			null,
		);
		assert.strictEqual(
			parseExtensionMessage({ type: 'snapshot', snapshot, generatedAtMs: '1', projectName: null }),
			null,
		);
		assert.strictEqual(
			parseExtensionMessage({ type: 'snapshot', snapshot, generatedAtMs: 1, projectName: null, x: 1 }),
			null,
		);
		assert.strictEqual(
			parseExtensionMessage({ type: 'snapshot', snapshot: { ...snapshot, extra: 1 }, generatedAtMs: 1, projectName: null }),
			null,
		);

		const error = parseExtensionMessage({
			type: 'error',
			code: 'DATABASE_ERROR',
			message: 'The shared database could not be read.',
		});
		assert.deepStrictEqual(error, {
			type: 'error',
			code: 'DATABASE_ERROR',
			message: 'The shared database could not be read.',
		});
		assert.strictEqual(parseExtensionMessage({ type: 'error', code: 'BOGUS', message: 'x' }), null);
		assert.strictEqual(parseExtensionMessage({ type: 'error', code: 'UNKNOWN', message: '' }), null);
		assert.strictEqual(
			parseExtensionMessage({ type: 'error', code: 'UNKNOWN', message: 'x'.repeat(301) }),
			null,
		);
		assert.strictEqual(
			parseExtensionMessage({ type: 'error', code: 'UNKNOWN', message: 'line\nbreak' }),
			null,
		);
		assert.strictEqual(
			parseExtensionMessage({ type: 'error', code: 'UNKNOWN', message: 'ok', extra: true }),
			null,
		);
		assert.strictEqual(parseExtensionMessage({ type: 'other' }), null);
		assert.strictEqual(parseExtensionMessage([]), null);
	});

	test('should carry the project filter in the snapshot message and require it', () => {
		const snapshot = validSnapshot();
		const filtered = parseExtensionMessage({
			type: 'snapshot',
			snapshot,
			generatedAtMs: 1_767_225_600_000,
			projectName: 'alpha',
		});
		assert.ok(filtered !== null && filtered.type === 'snapshot');
		assert.strictEqual(filtered.projectName, 'alpha');
		const unfiltered = parseExtensionMessage({
			type: 'snapshot',
			snapshot,
			generatedAtMs: 1_767_225_600_000,
			projectName: null,
		});
		assert.ok(unfiltered !== null && unfiltered.type === 'snapshot');
		assert.strictEqual(unfiltered.projectName, null);
		assert.strictEqual(
			parseExtensionMessage({ type: 'snapshot', snapshot, generatedAtMs: 1_767_225_600_000 }),
			null,
		);
		assert.strictEqual(
			parseExtensionMessage({
				type: 'snapshot',
				snapshot,
				generatedAtMs: 1_767_225_600_000,
				projectName: '',
			}),
			null,
		);
		assert.strictEqual(
			parseExtensionMessage({
				type: 'snapshot',
				snapshot,
				generatedAtMs: 1_767_225_600_000,
				projectName: 7,
			}),
			null,
		);
	});

	test('should accept only exact filter requests with a valid project name', () => {
		assert.deepStrictEqual(parseWebviewMessage({ type: 'filter', projectName: 'alpha' }), {
			type: 'filter',
			projectName: 'alpha',
		});
		assert.deepStrictEqual(parseWebviewMessage({ type: 'filter', projectName: '  alpha  ' }), {
			type: 'filter',
			projectName: 'alpha',
		});
		assert.deepStrictEqual(parseWebviewMessage({ type: 'filter', projectName: null }), {
			type: 'filter',
			projectName: null,
		});
		assert.strictEqual(parseWebviewMessage({ type: 'filter', projectName: '' }), null);
		assert.strictEqual(parseWebviewMessage({ type: 'filter', projectName: '   ' }), null);
		assert.strictEqual(parseWebviewMessage({ type: 'filter', projectName: 'a'.repeat(256) }), null);
		assert.strictEqual(parseWebviewMessage({ type: 'filter', projectName: 'line\nbreak' }), null);
		assert.strictEqual(parseWebviewMessage({ type: 'filter', projectName: 42 }), null);
		assert.strictEqual(parseWebviewMessage({ type: 'filter', projectName: undefined }), null);
		assert.strictEqual(parseWebviewMessage({ type: 'filter' }), null);
		assert.strictEqual(parseWebviewMessage({ type: 'filter', projectName: 'alpha', extra: true }), null);
	});

	test('should reject non-plain objects that mimic a webview request', () => {
		class FilterLike {
			readonly type = 'filter';
			readonly projectName = 'alpha';
		}
		class ReadyLike {
			readonly type = 'ready';
		}
		assert.strictEqual(parseWebviewMessage(new FilterLike()), null);
		assert.strictEqual(parseWebviewMessage(new ReadyLike()), null);
	});

	test('should normalize project filter values with a three-way result', () => {
		assert.strictEqual(normalizeProjectFilter(null), null);
		assert.strictEqual(normalizeProjectFilter('  alpha  '), 'alpha');
		assert.strictEqual(normalizeProjectFilter(''), undefined);
		assert.strictEqual(normalizeProjectFilter('   '), undefined);
		assert.strictEqual(normalizeProjectFilter('a'.repeat(255)), 'a'.repeat(255));
		assert.strictEqual(normalizeProjectFilter('a'.repeat(256)), undefined);
		assert.strictEqual(normalizeProjectFilter('a\u0007b'), undefined);
		assert.strictEqual(normalizeProjectFilter(42), undefined);
		assert.strictEqual(normalizeProjectFilter(undefined), undefined);
		assert.strictEqual(normalizeProjectFilter({ projectName: 'alpha' }), undefined);
	});
});
