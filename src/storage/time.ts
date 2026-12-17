const LOCAL_DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?$/;

/**
 * Normalizes plugin-compatible local date-time text (`YYYY-MM-DDTHH:mm[:ss[.fraction]]`)
 * to fixed seconds precision. Returns null for malformed or impossible calendar values.
 */
export function normalizeLocalDateTime(value: string): string | null {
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
	if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
		return null;
	}
	const pad = (part: number): string => String(part).padStart(2, '0');
	return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}`;
}

/** Fixed-width local date-time: lexical order equals chronological order in the DB. */
export function formatLocalDateTime(date: Date): string {
	const pad = (value: number): string => String(value).padStart(2, '0');
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Validates that a session interval is storable at seconds precision and strictly ordered
 * (sub-second ranges that collapse to the same second are rejected as degenerate).
 */
export function isValidSessionInterval(startTime: string, endTime: string): boolean {
	const start = normalizeLocalDateTime(startTime);
	const end = normalizeLocalDateTime(endTime);
	return start !== null && end !== null && end > start;
}
