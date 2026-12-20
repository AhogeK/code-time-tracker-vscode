function normalizeSeconds(totalSeconds: number): number {
	if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
		return 0;
	}
	return Math.floor(totalSeconds);
}

function pad2(value: number): string {
	return String(value).padStart(2, '0');
}

/**
 * Fixed-width clock duration `HH:mm:ss` used by the status bar (plugin parity).
 * Hours never roll into days; values are floored whole seconds, negative/NaN become zero.
 */
export function formatClockDuration(totalSeconds: number): string {
	const seconds = normalizeSeconds(totalSeconds);
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const rest = seconds % 60;
	return `${pad2(hours)}:${pad2(minutes)}:${pad2(rest)}`;
}

/**
 * Compact human duration (`2h 2m 17s`, `51m 37s`, `37s`, `0s`) used by the statistics panel.
 */
export function formatCompactDuration(totalSeconds: number): string {
	const seconds = normalizeSeconds(totalSeconds);
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const rest = seconds % 60;
	if (hours > 0) {
		return `${hours}h ${minutes}m ${rest}s`;
	}
	if (minutes > 0) {
		return `${minutes}m ${rest}s`;
	}
	return `${rest}s`;
}

const PERCENT_MAX_DECIMALS = 6;
const PERCENT_FLOOR = 10 ** -PERCENT_MAX_DECIMALS;

function trimTrailingZeros(fixed: string): string {
	if (!fixed.includes('.')) {
		return fixed;
	}
	let end = fixed.length;
	while (end > 0 && fixed[end - 1] === '0') {
		end -= 1;
	}
	if (end > 0 && fixed[end - 1] === '.') {
		end -= 1;
	}
	return fixed.slice(0, end);
}

/**
 * Formats a share with precision that follows the value: two decimals for ordinary shares,
 * extended for small positive shares so they never print as `0.0%` (which would be
 * indistinguishable from zero seconds). Trailing zeros are trimmed.
 */
export function formatPercent(part: number, total: number): string {
	if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0 || part <= 0) {
		return '0%';
	}
	const percent = (part / total) * 100;
	const decimals = Math.min(
		PERCENT_MAX_DECIMALS,
		Math.max(2, Math.ceil(-Math.log10(percent)) + 1),
	);
	const fixed = percent.toFixed(decimals);
	if (Number(fixed) === 0 && percent > 0) {
		return `<${PERCENT_FLOOR.toFixed(PERCENT_MAX_DECIMALS)}%`;
	}
	return `${trimTrailingZeros(fixed)}%`;
}

/**
 * Escapes untrusted inline text for a Markdown tooltip while preserving the displayed name:
 * Markdown/HTML punctuation is backslash-escaped, control characters and newlines flatten to
 * spaces, and the visible text is capped at `maxLength` code points on a code-point boundary.
 */
export function escapeMarkdownInline(value: string, maxLength = 80): string {
	const flattened = value
		.normalize('NFC')
		.replace(/[\u0000-\u001f\u007f]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	const codePoints = Array.from(flattened);
	const capped = (codePoints.length > maxLength ? codePoints.slice(0, maxLength).join('') : codePoints.join('')).trim();
	return capped.replace(/[\\`*_{}\[\]()#+\-.!|<>&]/g, '\\$&');
}
