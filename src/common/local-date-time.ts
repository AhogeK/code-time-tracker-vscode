/**
 * Canonical naive local date-time grammar shared by storage writes and statistics reads:
 * `YYYY-MM-DDTHH:mm[:ss[.fraction]]` where `fraction` is 1-9 digits truncated to milliseconds.
 */
export interface LocalDateTimeParts {
	readonly year: number;
	readonly month: number;
	readonly day: number;
	readonly hour: number;
	readonly minute: number;
	readonly second: number;
	readonly millisecond: number;
}

const LOCAL_DATE_TIME_PATTERN =
	/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?$/;

/**
 * Parses a local date-time string into validated wall-clock fields. Returns null for malformed
 * or impossible calendar values (including non-existent dates such as February 30).
 */
export function parseLocalDateTimeParts(value: string): LocalDateTimeParts | null {
	const match = LOCAL_DATE_TIME_PATTERN.exec(value);
	if (!match) {
		return null;
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const hour = Number(match[4]);
	const minute = Number(match[5]);
	const second = match[6] === undefined ? 0 : Number(match[6]);
	if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59 || day < 1) {
		return null;
	}
	const check = new Date(Date.UTC(year, month - 1, day));
	if (
		check.getUTCFullYear() !== year ||
		check.getUTCMonth() !== month - 1 ||
		check.getUTCDate() !== day
	) {
		return null;
	}
	const millisecond = match[7] === undefined ? 0 : Number(match[7].slice(0, 3).padEnd(3, '0'));
	return { year, month, day, hour, minute, second, millisecond };
}
