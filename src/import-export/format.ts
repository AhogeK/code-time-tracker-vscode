import { formatLocalDateTime, normalizeLocalDateTime } from '../storage/time';
import type { CodingSessionRecord, ImportSessionInput } from '../storage/models';
import { DataTransferError } from './errors';

export const EXPORT_VERSION = '1.0' as const;
export const MAX_TRANSFER_SESSIONS = 50_000;
export const MAX_TRANSFER_FILE_BYTES = 20 * 1024 * 1024;

export type ExportVersion = typeof EXPORT_VERSION;

export interface ExportSession {
	readonly sessionUuid: string;
	readonly userId: string;
	readonly projectName: string;
	readonly language: string;
	readonly platform: string;
	readonly ideName: string;
	readonly ideVersion?: string;
	readonly startTime: string;
	readonly endTime: string;
	readonly lastModified: string;
}

export interface ExportData {
	readonly exportVersion: ExportVersion;
	readonly exportTime: string;
	readonly totalSessions: number;
	readonly sessions: readonly ExportSession[];
}

export interface ExportRange {
	readonly startTime?: string;
	readonly endTime?: string;
}

export interface InclusiveDateRange {
	readonly startTime: string;
	readonly endTime: string;
}

export interface ParseExportOptions {
	readonly maxSessions?: number;
}

const ROOT_KEYS = ['exportVersion', 'exportTime', 'totalSessions', 'sessions'] as const;
const SESSION_KEYS = [
	'sessionUuid',
	'userId',
	'projectName',
	'language',
	'platform',
	'ideName',
	'ideVersion',
	'startTime',
	'endTime',
	'lastModified',
] as const;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const INVALID_JSON_MESSAGE = 'The selected file is not valid JSON.';
const INVALID_EXPORT_MESSAGE = 'The selected file is not a Code Time Tracker export.';
const INVALID_VERSION_MESSAGE = 'Unsupported export version.';
const INVALID_EXPORT_TIME_MESSAGE = 'The export time is invalid.';
const INVALID_COUNT_MESSAGE = 'The session count in the export file is invalid.';
const INVALID_SESSIONS_MESSAGE = 'The sessions list in the export file is invalid.';
const INVALID_SESSION_DATA_MESSAGE = 'The export failed because the shared database contains session data that cannot be exported safely.';

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function rowError(row: number, reason: string): DataTransferError {
	return new DataTransferError('IMPORT_INVALID', `Invalid session at row ${row}: ${reason}`);
}

function assertAllowedKeys(record: Record<string, unknown>, allowed: readonly string[], error: string): void {
	for (const key of Object.keys(record)) {
		if (FORBIDDEN_KEYS.has(key) || !allowed.includes(key)) {
			throw new DataTransferError('IMPORT_INVALID', error);
		}
	}
}

function requireTimestamp(value: unknown, row: number | undefined, label: string): string {
	if (typeof value !== 'string') {
		throw row === undefined
			? new DataTransferError('IMPORT_INVALID', label)
			: rowError(row, `${label} is invalid.`);
	}
	const normalized = normalizeLocalDateTime(value);
	if (normalized === null) {
		throw row === undefined
			? new DataTransferError('IMPORT_INVALID', label)
			: rowError(row, `${label} is invalid.`);
	}
	return normalized;
}

function sessionFieldError(row: number, reason: string): never {
	throw rowError(row, reason);
}

function parseSession(value: unknown, row: number): ExportSession {
	if (!isPlainRecord(value)) {
		throw rowError(row, 'the session must be an object.');
	}
	for (const key of Object.keys(value)) {
		if (FORBIDDEN_KEYS.has(key) || !SESSION_KEYS.includes(key as (typeof SESSION_KEYS)[number])) {
			throw rowError(row, 'the session contains an unexpected field.');
		}
	}
	const record = value;
	const sessionUuid = record.sessionUuid;
	if (typeof sessionUuid !== 'string' || !UUID_PATTERN.test(sessionUuid)) {
		sessionFieldError(row, 'sessionUuid is invalid.');
	}
	const userId = record.userId;
	if (
		typeof userId !== 'string' ||
		userId.length === 0 ||
		userId.trim().length === 0 ||
		userId.length > 255
	) {
		sessionFieldError(row, 'userId is invalid.');
	}
	const projectName = record.projectName;
	if (typeof projectName !== 'string' || projectName.length > 255) {
		sessionFieldError(row, 'projectName is invalid.');
	}
	const language = record.language;
	if (typeof language !== 'string' || language.length > 50) {
		sessionFieldError(row, 'language is invalid.');
	}
	const platform = record.platform;
	if (typeof platform !== 'string' || platform.length > 50) {
		sessionFieldError(row, 'platform is invalid.');
	}
	const ideName = record.ideName;
	if (typeof ideName !== 'string' || ideName.length > 100) {
		sessionFieldError(row, 'ideName is invalid.');
	}
	let ideVersion: string | undefined;
	if ('ideVersion' in record && record.ideVersion !== null && record.ideVersion !== undefined) {
		if (typeof record.ideVersion !== 'string' || record.ideVersion.length > 50) {
			sessionFieldError(row, 'ideVersion is invalid.');
		}
		ideVersion = record.ideVersion;
	}
	const startTime = requireTimestamp(record.startTime, row, 'startTime');
	const endTime = requireTimestamp(record.endTime, row, 'endTime');
	const lastModified = requireTimestamp(record.lastModified, row, 'lastModified');
	if (endTime <= startTime) {
		sessionFieldError(row, 'endTime must be after startTime.');
	}
	const session: ExportSession = {
		sessionUuid,
		userId,
		projectName,
		language,
		platform,
		ideName,
		...(ideVersion === undefined ? {} : { ideVersion }),
		startTime,
		endTime,
		lastModified,
	};
	return session;
}

function maxSessionsFrom(options?: ParseExportOptions): number {
	const value = options?.maxSessions ?? MAX_TRANSFER_SESSIONS;
	if (!Number.isInteger(value) || value < 0) {
		return MAX_TRANSFER_SESSIONS;
	}
	return value;
}

/** Strictly validates untrusted parsed JSON against the JetBrains-compatible v1.0 shape. */
export function parseExportData(value: unknown, options?: ParseExportOptions): ExportData {
	if (!isPlainRecord(value)) {
		throw new DataTransferError('IMPORT_INVALID', INVALID_EXPORT_MESSAGE);
	}
	assertAllowedKeys(value, ROOT_KEYS, INVALID_EXPORT_MESSAGE);
	if (value.exportVersion !== EXPORT_VERSION) {
		throw new DataTransferError('IMPORT_INVALID', INVALID_VERSION_MESSAGE);
	}
	if (typeof value.exportTime !== 'string') {
		throw new DataTransferError('IMPORT_INVALID', INVALID_EXPORT_TIME_MESSAGE);
	}
	const exportTime = normalizeLocalDateTime(value.exportTime);
	if (exportTime === null) {
		throw new DataTransferError('IMPORT_INVALID', INVALID_EXPORT_TIME_MESSAGE);
	}
	const totalSessions = value.totalSessions;
	if (typeof totalSessions !== 'number' || !Number.isSafeInteger(totalSessions) || totalSessions < 0) {
		throw new DataTransferError('IMPORT_INVALID', INVALID_COUNT_MESSAGE);
	}
	if (!Array.isArray(value.sessions)) {
		throw new DataTransferError('IMPORT_INVALID', INVALID_SESSIONS_MESSAGE);
	}
	const maxSessions = maxSessionsFrom(options);
	if (value.sessions.length > maxSessions) {
		throw new DataTransferError(
			'IMPORT_INVALID',
			`The export contains too many sessions (maximum ${maxSessions}).`,
		);
	}
	if (totalSessions !== value.sessions.length) {
		throw new DataTransferError(
			'IMPORT_INVALID',
			'The session count does not match the sessions list.',
		);
	}
	const sessions = value.sessions.map((entry, index) => parseSession(entry, index + 1));
	return {
		exportVersion: EXPORT_VERSION,
		exportTime,
		totalSessions,
		sessions,
	};
}

/** Parses untrusted JSON text; BOM-tolerant and never forwards raw parser errors. */
export function parseExportDataText(text: string, options?: ParseExportOptions): ExportData {
	if (typeof text !== 'string') {
		throw new DataTransferError('IMPORT_INVALID', INVALID_EXPORT_MESSAGE);
	}
	const withoutBom = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
	let value: unknown;
	try {
		value = JSON.parse(withoutBom);
	} catch {
		throw new DataTransferError('IMPORT_INVALID', INVALID_JSON_MESSAGE);
	}
	return parseExportData(value, options);
}

function exportFailure(): DataTransferError {
	return new DataTransferError('EXPORT_FAILED', INVALID_SESSION_DATA_MESSAGE);
}

function validateExportRecord(record: CodingSessionRecord): ExportSession {
	if (typeof record.sessionUuid !== 'string' || !UUID_PATTERN.test(record.sessionUuid)) {
		throw exportFailure();
	}
	if (typeof record.userId !== 'string' || record.userId.trim().length === 0 || record.userId.length > 255) {
		throw exportFailure();
	}
	if (typeof record.projectName !== 'string' || record.projectName.length > 255) {
		throw exportFailure();
	}
	if (typeof record.language !== 'string' || record.language.length > 50) {
		throw exportFailure();
	}
	if (typeof record.platform !== 'string' || record.platform.length > 50) {
		throw exportFailure();
	}
	if (typeof record.ideName !== 'string' || record.ideName.length > 100) {
		throw exportFailure();
	}
	let ideVersion: string | undefined;
	if (record.ideVersion !== null) {
		if (typeof record.ideVersion !== 'string' || record.ideVersion.length > 50) {
			throw exportFailure();
		}
		ideVersion = record.ideVersion;
	}
	const startTime = normalizeLocalDateTime(record.startTime);
	const endTime = normalizeLocalDateTime(record.endTime);
	const lastModified = normalizeLocalDateTime(record.lastModified);
	if (startTime === null || endTime === null || lastModified === null || endTime <= startTime) {
		throw exportFailure();
	}
	const session: ExportSession = {
		sessionUuid: record.sessionUuid,
		userId: record.userId,
		projectName: record.projectName,
		language: record.language,
		platform: record.platform,
		ideName: record.ideName,
		...(ideVersion === undefined ? {} : { ideVersion }),
		startTime,
		endTime,
		lastModified,
	};
	return session;
}

/** Maps active storage rows to the plugin-compatible export payload; validates round-trip parity. */
export function createExportData(
	records: readonly CodingSessionRecord[],
	now: Date = new Date(),
): ExportData {
	if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
		throw exportFailure();
	}
	const sessions = records.map(validateExportRecord);
	return {
		exportVersion: EXPORT_VERSION,
		exportTime: formatLocalDateTime(now),
		totalSessions: sessions.length,
		sessions,
	};
}

export function serializeExportData(data: ExportData): string {
	return `${JSON.stringify(data, null, 2)}\n`;
}

/** Maps a validated export session to the existing storage import input. */
export function toImportSessionInput(session: ExportSession): ImportSessionInput {
	return {
		sessionUuid: session.sessionUuid,
		userId: session.userId,
		projectName: session.projectName,
		language: session.language,
		platform: session.platform,
		ideName: session.ideName,
		...(session.ideVersion === undefined ? {} : { ideVersion: session.ideVersion }),
		startTime: session.startTime,
		endTime: session.endTime,
		lastModified: session.lastModified,
	};
}

function isLeapYear(year: number): boolean {
	return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
	switch (month) {
		case 2:
			return isLeapYear(year) ? 29 : 28;
		case 4:
		case 6:
		case 9:
		case 11:
			return 30;
		default:
			return 31;
	}
}

/** Validates a YYYY-MM-DD civil date supported by the four-digit storage grammar (0100..9999). */
export function isValidLocalDate(value: string): boolean {
	if (typeof value !== 'string') {
		return false;
	}
	const match = DATE_PATTERN.exec(value);
	if (!match) {
		return false;
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (year < 100 || year > 9999 || month < 1 || month > 12 || day < 1) {
		return false;
	}
	return day <= daysInMonth(year, month);
}

function pad2(value: number): string {
	return String(value).padStart(2, '0');
}

/**
 * Converts inclusive civil dates to the half-open local wall-clock range used by storage.
 * Pure integer arithmetic: no local Date/timezone/DST constructors. `9999-12-31` cannot be an
 * end date because its exclusive next day is outside the four-digit timestamp grammar.
 */
export function buildInclusiveDateRange(startDate: string, endDate: string): InclusiveDateRange | null {
	if (!isValidLocalDate(startDate) || !isValidLocalDate(endDate) || startDate > endDate) {
		return null;
	}
	const match = DATE_PATTERN.exec(endDate);
	if (!match) {
		return null;
	}
	let year = Number(match[1]);
	let month = Number(match[2]);
	let day = Number(match[3]) + 1;
	if (day > daysInMonth(year, month)) {
		day = 1;
		month += 1;
		if (month > 12) {
			month = 1;
			year += 1;
		}
	}
	if (year > 9999) {
		return null;
	}
	return {
		startTime: `${startDate}T00:00:00`,
		endTime: `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}T00:00:00`,
	};
}
