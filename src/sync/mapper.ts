import { parseLocalDateTimeParts } from '../common/local-date-time';
import type { CodingSessionRecord } from '../storage/models';
import { formatLocalDateTime, isValidSessionInterval } from '../storage/time';
import type { SyncSessionPayload } from './types';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_INSTANT_PATTERN =
	/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

/** Converts a naive local wall-clock timestamp to its UTC ISO-8601 instant. */
export function localDateTimeToInstant(value: string): string | undefined {
	const parts = parseLocalDateTimeParts(value);
	if (parts === null) {
		return undefined;
	}
	const date = new Date(0);
	date.setFullYear(parts.year, parts.month - 1, parts.day);
	date.setHours(parts.hour, parts.minute, parts.second, parts.millisecond);
	if (!Number.isFinite(date.getTime())) {
		return undefined;
	}
	return date.toISOString();
}

/**
 * Converts a strict UTC ISO-8601 instant (`Z` or `±HH:mm` offset) to a seconds-precision
 * local wall-clock timestamp. Offset-less or impossible dates are rejected.
 */
export function instantToLocalDateTime(value: string): string | undefined {
	const match = ISO_INSTANT_PATTERN.exec(value);
	if (match === null) {
		return undefined;
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const hour = Number(match[4]);
	const minute = Number(match[5]);
	const second = Number(match[6]);
	if (
		year < 100 ||
		month < 1 ||
		month > 12 ||
		day < 1 ||
		hour > 23 ||
		minute > 59 ||
		second > 59
	) {
		return undefined;
	}
	const fraction = match[7];
	const milliseconds = fraction === undefined ? 0 : Number(fraction.slice(0, 3).padEnd(3, '0'));
	const probe = new Date(0);
	probe.setUTCFullYear(year, month - 1, day);
	probe.setUTCHours(hour, minute, second, milliseconds);
	if (
		probe.getUTCFullYear() !== year ||
		probe.getUTCMonth() !== month - 1 ||
		probe.getUTCDate() !== day ||
		probe.getUTCHours() !== hour ||
		probe.getUTCMinutes() !== minute ||
		probe.getUTCSeconds() !== second
	) {
		return undefined;
	}
	let offsetMinutes = 0;
	const zone = match[8];
	if (zone !== 'Z') {
		const sign = zone.startsWith('-') ? -1 : 1;
		const offsetHours = Number(zone.slice(1, 3));
		const offsetRemaining = Number(zone.slice(4, 6));
		if (offsetHours > 23 || offsetRemaining > 59) {
			return undefined;
		}
		offsetMinutes = sign * (offsetHours * 60 + offsetRemaining);
	}
	const epochMs = probe.getTime() - offsetMinutes * 60_000;
	const instant = new Date(epochMs);
	if (Number.isNaN(instant.getTime())) {
		return undefined;
	}
	return formatLocalDateTime(instant);
}

/**
 * Maps a local session row to the push wire payload, validating every server bound.
 * Returns undefined when the row cannot be sent; over-long optional IDE fields are omitted.
 */
export function toSyncSessionPayload(record: CodingSessionRecord): SyncSessionPayload | undefined {
	if (!UUID_PATTERN.test(record.sessionUuid)) {
		return undefined;
	}
	const projectName = record.projectName.trim();
	if (record.projectName.length < 1 || record.projectName.length > 255 || projectName.length < 1) {
		return undefined;
	}
	const language = record.language.trim();
	if (record.language.length < 1 || record.language.length > 50 || language.length < 1) {
		return undefined;
	}
	if (!isValidSessionInterval(record.startTime, record.endTime)) {
		return undefined;
	}
	if (
		!Number.isInteger(record.syncVersion) ||
		record.syncVersion < 0 ||
		record.syncVersion > 2_147_483_647
	) {
		return undefined;
	}
	const startTime = localDateTimeToInstant(record.startTime);
	const endTime = localDateTimeToInstant(record.endTime);
	const clientModifiedAt = localDateTimeToInstant(record.lastModified);
	if (startTime === undefined || endTime === undefined || clientModifiedAt === undefined) {
		return undefined;
	}
	const ideName = record.ideName;
	const ideVersion = record.ideVersion;
	return {
		sessionUuid: record.sessionUuid,
		projectName: record.projectName,
		language: record.language,
		startTime,
		endTime,
		clientModifiedAt,
		clientVersion: record.syncVersion,
		...(ideName.trim().length > 0 && ideName.length <= 100 ? { ideName } : {}),
		...(ideVersion !== null &&
		ideVersion.trim().length > 0 &&
		ideVersion.length <= 50
			? { ideVersion }
			: {}),
		deleted: false,
	};
}
