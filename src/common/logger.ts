import { AppError } from './errors';
import { redactSecrets } from './redact';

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

/**
 * Wraps a VS Code `LogOutputChannel` so every line passes through redaction.
 * Callers must never pass user source content.
 */
export function createLogger(channel: LogSink): Logger {
	const line = (message: string, error?: unknown): string => {
		const suffix = error === undefined ? '' : ` | ${describeError(error)}`;
		return redactSecrets(`${message}${suffix}`);
	};
	return {
		trace: (message) => channel.trace(redactSecrets(message)),
		debug: (message) => channel.debug(redactSecrets(message)),
		info: (message) => channel.info(redactSecrets(message)),
		warn: (message, error) => channel.warn(line(message, error)),
		error: (message, error) => channel.error(line(message, error)),
	};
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
