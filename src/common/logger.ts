import { APP_ERROR_CODES, AppError } from './errors';
import { redactSecrets } from './redact';

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error';

export interface LogRecord {
	readonly level: LogLevel;
	readonly at: string;
	readonly message: string;
}

export interface LogBuffer {
	push(record: LogRecord): void;
	snapshot(): readonly LogRecord[];
	clear(): void;
}

export const MAX_LOG_RECORD_CHARS = 600;

const DEFAULT_LOG_BUFFER_CAPACITY = 200;
const MIN_LOG_BUFFER_CAPACITY = 1;
const MAX_LOG_BUFFER_CAPACITY = 1000;

export interface LogBufferOptions {
	readonly capacity?: number;
}

export interface Logger {
	trace(message: string): void;
	debug(message: string): void;
	info(message: string): void;
	warn(message: string, error?: unknown): void;
	error(message: string, error?: unknown): void;
}

/** Minimal log sink satisfied by VS Code's `LogOutputChannel`. */
export interface LogSink {
	trace(message: string): void;
	debug(message: string): void;
	info(message: string): void;
	warn(message: string): void;
	error(message: string): void;
}

export interface LoggerOptions {
	readonly buffer?: LogBuffer;
	readonly now?: () => Date;
}

const KNOWN_ERROR_CODES: ReadonlySet<string> = new Set(APP_ERROR_CODES);

function normalizeCapacity(capacity: number | undefined): number {
	if (typeof capacity !== 'number' || !Number.isFinite(capacity)) {
		return DEFAULT_LOG_BUFFER_CAPACITY;
	}
	return Math.min(Math.max(Math.floor(capacity), MIN_LOG_BUFFER_CAPACITY), MAX_LOG_BUFFER_CAPACITY);
}

/** Bounded in-memory ring of recent redacted log records, oldest → newest. */
export function createLogBuffer(options?: LogBufferOptions): LogBuffer {
	const capacity = normalizeCapacity(options?.capacity);
	let records: LogRecord[] = [];
	return {
		push: (record) => {
			records.push({ ...record });
			if (records.length > capacity) {
				records = records.slice(records.length - capacity);
			}
		},
		snapshot: () => records.map((record) => ({ ...record })),
		clear: () => {
			records = [];
		},
	};
}

function truncateRecord(message: string): string {
	if (message.length <= MAX_LOG_RECORD_CHARS) {
		return message;
	}
	return `${message.slice(0, MAX_LOG_RECORD_CHARS - 3)}...`;
}

/**
 * Wraps a VS Code `LogOutputChannel` so every line passes through redaction and, when a
 * buffer is supplied, is also retained as a bounded timestamped record.
 * Callers must never pass user source content.
 */
export function createLogger(channel: LogSink, options?: LoggerOptions): Logger {
	const buffer = options?.buffer;
	const now = options?.now ?? (() => new Date());
	const remember = (level: LogLevel, text: string): void => {
		if (!buffer) {
			return;
		}
		buffer.push({ level, at: now().toISOString(), message: truncateRecord(text) });
	};
	const line = (message: string, error?: unknown): string => {
		const suffix = error === undefined ? '' : ` | ${describeError(error)}`;
		return redactSecrets(`${message}${suffix}`);
	};
	return {
		trace: (message) => {
			const text = redactSecrets(message);
			channel.trace(text);
			remember('trace', text);
		},
		debug: (message) => {
			const text = redactSecrets(message);
			channel.debug(text);
			remember('debug', text);
		},
		info: (message) => {
			const text = redactSecrets(message);
			channel.info(text);
			remember('info', text);
		},
		warn: (message, error) => {
			const text = line(message, error);
			channel.warn(text);
			remember('warn', text);
		},
		error: (message, error) => {
			const text = line(message, error);
			channel.error(text);
			remember('error', text);
		},
	};
}

/**
 * Safe single-token summary for log suffixes. Never includes raw messages, causes or stacks,
 * and tolerates throwing getters on hostile error-like objects.
 */
export function errorLogTag(error: unknown): string {
	try {
		if (error instanceof AppError) {
			let code: unknown;
			try {
				code = error.code;
			} catch {
				code = undefined;
			}
			if (typeof code !== 'string' || !KNOWN_ERROR_CODES.has(code)) {
				return 'UNKNOWN';
			}
			const safeCode = code;
			let traceId: unknown;
			try {
				traceId = error.traceId;
			} catch {
				traceId = undefined;
			}
			if (typeof traceId === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(traceId)) {
				return `${safeCode} traceId=${traceId}`;
			}
			return safeCode;
		}
		if (error instanceof Error) {
			let name: unknown;
			try {
				name = error.name;
			} catch {
				name = undefined;
			}
			return typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ? name : 'Error';
		}
		return 'unknown error';
	} catch {
		return 'unknown error';
	}
}

/** Formats an unknown thrown value into a single redaction-safe diagnostic string. */
export function describeError(error: unknown): string {
	if (error instanceof AppError) {
		const parts = [`${error.code}: ${error.message}`];
		if (error.hint) {
			parts.push(`hint=${error.hint}`);
		}
		if (error.traceId && /^[A-Za-z0-9-]{1,64}$/.test(error.traceId)) {
			parts.push(`traceId=${error.traceId}`);
		}
		if (error.cause !== undefined) {
			parts.push(`cause=${describeError(error.cause)}`);
		}
		return parts.join(' ');
	}
	if (error instanceof Error) {
		// Never include the stack: it carries absolute file paths into logs.
		return redactSecrets(`${error.name}: ${error.message}`);
	}
	return String(error);
}
