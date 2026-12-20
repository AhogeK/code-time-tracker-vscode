import * as assert from 'assert';
import {
	escapeMarkdownInline,
	formatClockDuration,
	formatCompactDuration,
	formatPercent,
} from '../common/duration';

suite('Duration formatting', () => {
	test('should format clock durations without rolling hours into days', () => {
		assert.strictEqual(formatClockDuration(0), '00:00:00');
		assert.strictEqual(formatClockDuration(61), '00:01:01');
		assert.strictEqual(formatClockDuration(3_600), '01:00:00');
		assert.strictEqual(formatClockDuration(123 * 3600 + 5 * 60 + 7), '123:05:07');
		assert.strictEqual(formatClockDuration(-5), '00:00:00');
		assert.strictEqual(formatClockDuration(Number.NaN), '00:00:00');
		assert.strictEqual(formatClockDuration(59.9), '00:00:59');
	});

	test('should format compact durations with hours as the largest unit', () => {
		assert.strictEqual(formatCompactDuration(0), '0s');
		assert.strictEqual(formatCompactDuration(37), '37s');
		assert.strictEqual(formatCompactDuration(51 * 60 + 37), '51m 37s');
		assert.strictEqual(formatCompactDuration(2 * 3600 + 2 * 60 + 17), '2h 2m 17s');
		assert.strictEqual(formatCompactDuration(26 * 3600), '26h 0m 0s');
		assert.strictEqual(formatCompactDuration(-1), '0s');
		assert.strictEqual(formatCompactDuration(Number.POSITIVE_INFINITY), '0s');
	});

	test('should escape Markdown punctuation while preserving displayed text', () => {
		assert.strictEqual(escapeMarkdownInline('my_app C++ <b>& [link](x)'), 'my\\_app C\\+\\+ \\<b\\>\\& \\[link\\]\\(x\\)');
		assert.strictEqual(escapeMarkdownInline(' a\tb\nc\u007f '), 'a b c');
		assert.strictEqual(Array.from(escapeMarkdownInline('a'.repeat(100))).length, 80);
		assert.strictEqual(escapeMarkdownInline('😀'), '😀');
	});

	test('should format percentages with adaptive precision and zero-safe totals', () => {
		assert.strictEqual(formatPercent(1, 3), '33.33%');
		assert.strictEqual(formatPercent(1, 1), '100%');
		assert.strictEqual(formatPercent(0, 10), '0%');
		assert.strictEqual(formatPercent(5, 0), '0%');
		assert.strictEqual(formatPercent(-2, 10), '0%');
		assert.strictEqual(formatPercent(Number.NaN, 10), '0%');
		assert.strictEqual(formatPercent(3, 108_000), '0.0028%');
		assert.strictEqual(formatPercent(1, 1_000_000_000), '<0.000001%');
		assert.notStrictEqual(formatPercent(1, 1_000_000), '0.0%');
	});
});
