import * as assert from 'assert';
import type { StatsSnapshot } from '../stats/models';
import { parseExtensionMessage, parseWebviewMessage } from '../webview/protocol';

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

		const snapshot = validSnapshot();
		const message = parseExtensionMessage({
			type: 'snapshot',
			snapshot,
			generatedAtMs: 1_767_225_600_000,
		});
		assert.ok(message !== null && message.type === 'snapshot');
		assert.notStrictEqual(message.snapshot, snapshot);
		assert.strictEqual(parseExtensionMessage({ type: 'snapshot', snapshot, generatedAtMs: -1 }), null);
		assert.strictEqual(parseExtensionMessage({ type: 'snapshot', snapshot, generatedAtMs: 1.5 }), null);
		assert.strictEqual(parseExtensionMessage({ type: 'snapshot', snapshot, generatedAtMs: '1' }), null);
		assert.strictEqual(parseExtensionMessage({ type: 'snapshot', snapshot, generatedAtMs: 1, x: 1 }), null);
		assert.strictEqual(
			parseExtensionMessage({ type: 'snapshot', snapshot: { ...snapshot, extra: 1 }, generatedAtMs: 1 }),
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
});
