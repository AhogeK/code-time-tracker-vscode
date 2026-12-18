import * as assert from 'assert';
import { formatLocalDateTime, normalizeLocalDateTime, isValidSessionInterval } from '../storage/time';

suite('Storage local time', () => {
	test('should format local date-time with fixed seconds precision', () => {
		const date = new Date(2026, 11, 18, 9, 5, 3, 456);
		assert.strictEqual(normalizeLocalDateTime(`${date.getFullYear()}-12-18T09:05:03`), '2026-12-18T09:05:03');
	});

	test('should preserve four-digit years 0100-0999', () => {
		assert.strictEqual(normalizeLocalDateTime('0100-02-28T09:05:03'), '0100-02-28T09:05:03');
		assert.strictEqual(normalizeLocalDateTime('0999-12-31T23:59:59.900'), '0999-12-31T23:59:59');
		const date = new Date(100, 1, 28, 9, 5, 3);
		assert.strictEqual(formatLocalDateTime(date), '0100-02-28T09:05:03');
	});

	test('should normalize plugin minute and fractional timestamp variants', () => {
		assert.strictEqual(normalizeLocalDateTime('2026-12-18T10:30'), '2026-12-18T10:30:00');
		assert.strictEqual(normalizeLocalDateTime('2026-12-18T10:30:05.123456789'), '2026-12-18T10:30:05');
		assert.strictEqual(normalizeLocalDateTime('2026-02-30T10:00'), null);
		assert.strictEqual(normalizeLocalDateTime('not-a-date'), null);
	});

	test('should reject degenerate, collapsed sub-second and reversed intervals', () => {
		assert.strictEqual(isValidSessionInterval('2026-12-18T09:00:00', '2026-12-18T09:00:01'), true);
		assert.strictEqual(isValidSessionInterval('2026-12-18T09:00', '2026-12-18T09:01'), true);
		assert.strictEqual(isValidSessionInterval('2026-12-18T09:00:00', '2026-12-18T09:00:00'), false);
		assert.strictEqual(isValidSessionInterval('2026-12-18T09:00:00.900', '2026-12-18T09:00:00.950'), false);
		assert.strictEqual(isValidSessionInterval('2026-12-18T09:00:01', '2026-12-18T09:00:00'), false);
	});
});
