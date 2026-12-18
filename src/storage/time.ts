import { parseLocalDateTimeParts } from '../common/local-date-time';

/**
 * Normalizes plugin-compatible local date-time text (`YYYY-MM-DDTHH:mm[:ss[.fraction]]`)
 * to fixed seconds precision. Returns null for malformed or impossible calendar values.
 */
export function normalizeLocalDateTime(value: string): string | null {
	const parts = parseLocalDateTimeParts(value);
	if (parts === null) {
		return null;
	}
	const pad = (part: number): string => String(part).padStart(2, '0');
	const year = String(parts.year).padStart(4, '0');
	return `${year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`;
}

/** Fixed-width local date-time: lexical order equals chronological order in the DB. */
export function formatLocalDateTime(date: Date): string {
	const pad = (value: number): string => String(value).padStart(2, '0');
	const year = String(date.getFullYear()).padStart(4, '0');
	return `${year}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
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
