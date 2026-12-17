export interface CanonicalServerUrl {
	/** Base URL without trailing slash, including any context path such as `/ctt-server`. */
	readonly baseUrl: string;
	/** Scheme + host + port; the API key is bound to this origin. */
	readonly origin: string;
	readonly isLoopback: boolean;
}

export type ServerUrlResult =
	| { readonly ok: true; readonly value: CanonicalServerUrl }
	| { readonly ok: false; readonly reason: string };

/**
 * Validates and normalizes the configured ctt-server URL. Plain HTTP is accepted only for
 * loopback hosts so the API key never travels unencrypted to a remote host.
 */
export function canonicalizeServerUrl(raw: string): ServerUrlResult {
	const trimmed = raw.trim();
	if (trimmed.length === 0) {
		return { ok: false, reason: 'Server URL is empty.' };
	}
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return { ok: false, reason: 'Server URL is not a valid URL.' };
	}
	if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
		return { ok: false, reason: 'Server URL must use http or https.' };
	}
	const hasUserInfo = parsed.username.length > 0 || /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(trimmed);
	if (hasUserInfo) {
		return { ok: false, reason: 'Server URL must not contain embedded credentials.' };
	}
	if (trimmed.includes('?') || trimmed.includes('#') || parsed.search.length > 0 || parsed.hash.length > 0) {
		return { ok: false, reason: 'Server URL must not contain a query string or fragment.' };
	}
	const isLoopback =
		parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]';
	if (parsed.protocol === 'http:' && !isLoopback) {
		return { ok: false, reason: 'Server URL must use https unless it points to localhost.' };
	}
	const baseUrl = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
	return { ok: true, value: { baseUrl, origin: parsed.origin, isLoopback } };
}
