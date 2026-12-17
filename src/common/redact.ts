const API_KEY_PATTERN = /\bcttak_[A-Za-z0-9_-]+/g;
const AUTH_HEADER_PATTERN =
	/(?<![A-Za-z0-9_-])(["']?(?:Authorization|Proxy-Authorization|Cookie|Set-Cookie|X-Api-Key|X-Auth-Token)["']?\s*[:=]\s*)("[^"\r\n]*"|'[^'\r\n]*'|(?:Bearer|Basic)\s+[^\r\n]+|[^\r\n]+)/gi;
const AUTH_SCHEME_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const URL_USERINFO_PATTERN = /\b(https?:\/\/)[^/\s:@]+(?::[^/\s@]*)?@/gi;
const EMAIL_PATTERN = /\b([A-Za-z0-9._%+-])([A-Za-z0-9._%+-]*)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const HOME_PATH_PATTERN = /\/(Users|home)\/[A-Za-z0-9._-]+/g;
const WINDOWS_HOME_PATTERN = /\b([A-Za-z]:\\Users)\\[^\\\s"']+/gi;
const SECRET_FIELD_NAMES = 'apiKey|api_key|api-key|rawKey|access_token|token|secret|passwd|auth';
const QUERY_SECRET_PATTERN = new RegExp(`([?&](?:${SECRET_FIELD_NAMES})=)[^&\\s#]*`, 'gi');
const KEY_VALUE_SECRET_PATTERN = new RegExp(
	`((?<![?&])(?:"|')?(?:${SECRET_FIELD_NAMES})(?:"|')?\\s*[:=]\\s*)("[^"]*"|'[^']*'|[^\\s,}]+)`,
	'gi',
);

function maskKeyValue(_match: string, prefix: string, value: string): string {
	const quoted = value.startsWith('"') || value.startsWith("'");
	return `${prefix}${quoted ? '"***"' : '***'}`;
}

/**
 * Masks credentials, home-directory paths and personal identifiers before text reaches
 * logs, diagnostics or error details. Server `traceId` values stay intact because they
 * are opaque, bounded support ids and never match these patterns.
 */
export function redactSecrets(text: string): string {
	return text
		.replace(URL_USERINFO_PATTERN, '$1***@')
		.replace(AUTH_HEADER_PATTERN, '$1***')
		.replace(AUTH_SCHEME_PATTERN, '$1 ***')
		.replace(API_KEY_PATTERN, 'cttak_***')
		.replace(EMAIL_PATTERN, (_match, first: string, _rest: string, domain: string) => `${first}***@${domain}`)
		.replace(HOME_PATH_PATTERN, '/$1/***')
		.replace(WINDOWS_HOME_PATTERN, '$1\\***')
		.replace(QUERY_SECRET_PATTERN, '$1***')
		.replace(KEY_VALUE_SECRET_PATTERN, maskKeyValue);
}
