const API_KEY_PATTERN = /\bcttak_[A-Za-z0-9_-]+/g;
const AUTH_HEADER_PATTERN =
	/(?<![A-Za-z0-9_-])(["']?(?:Authorization|Proxy-Authorization|Cookie|Set-Cookie|X-Api-Key|X-Auth-Token)["']?\s*[:=]\s*)("[^"\r\n]*"|'[^'\r\n]*'|(?:Bearer|Basic)\s+[^\r\n]+|[^\r\n]+)/gi;
const AUTH_SCHEME_PATTERN = /\b(Bearer|Basic)\s+\S+/gi;
const URL_USERINFO_PATTERN = /\b(https?:\/\/)[^/\s:@]+(?::[^/\s@]*)?@/gi;
const FULL_URL_PATTERN = /\bhttps?:\/\/[^\s"'<>]+/gi;
const EMAIL_PATTERN = /\b([A-Za-z0-9._%+-])([A-Za-z0-9._%+-]*)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const HOME_PATH_PATTERN = /\/(Users|home)\/[A-Za-z0-9._-]+/g;
const WINDOWS_HOME_PATTERN = /\b([A-Za-z]:\\Users)\\[^\\\s"']+/gi;
const SECRET_FIELD_NAMES = 'apiKey|api_key|api-key|rawKey|access_token|token|secret|passwd|auth';
const QUERY_SECRET_PATTERN = new RegExp(`([?&](?:${SECRET_FIELD_NAMES})=)[^&\\s#]*`, 'gi');
const KEY_VALUE_SECRET_PATTERN = new RegExp(
	`((?<![?&])(?:"|')?(?:${SECRET_FIELD_NAMES})(?:"|')?\\s*[:=]\\s*)("[^"]*"|'[^']*'|[^\\s,}]+)`,
	'gi',
);
const IDENTIFIER_FIELD_NAMES =
	'serverUserId|sessionUuid|sessionId|deviceId|userId|user_id|device_id|ownerUserId|owner_user_id';
const LABELED_IDENTIFIER_PATTERN = new RegExp(
	`((?<![A-Za-z0-9_])(?:"|')?(?:${IDENTIFIER_FIELD_NAMES})(?:"|')?\\s*[:=]\\s*)("[^"]*"|'[^']*'|[^\\s,}]+)`,
	'gi',
);
const BARE_UUID_PATTERN = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;

function maskKeyValue(_match: string, prefix: string, value: string): string {
	const quoted = value.startsWith('"') || value.startsWith("'");
	return `${prefix}${quoted ? '"***"' : '***'}`;
}

function maskFullUrl(match: string): string {
	const trailingMatch = /[.,;:!?)\]}]+$/.exec(match);
	const trailing = trailingMatch ? trailingMatch[0] : '';
	const url = trailing.length > 0 ? match.slice(0, match.length - trailing.length) : match;
	const separator = url.indexOf('://');
	return `${url.slice(0, separator + 3)}***${trailing}`;
}

function maskBareUuid(match: string, offset: number, whole: string): string {
	if (offset >= 'traceId='.length && whole.slice(offset - 'traceId='.length, offset) === 'traceId=') {
		const preceding = offset === 'traceId='.length ? undefined : whole.charAt(offset - 'traceId='.length - 1);
		if (preceding === undefined || !/[A-Za-z0-9_]/.test(preceding)) {
			return match;
		}
	}
	return '***';
}

/**
 * Masks credentials, home-directory paths and personal identifiers before text reaches
 * logs, diagnostics or error details. Server `traceId` values stay intact because they
 * are opaque, bounded support ids and never match these patterns.
 */
export function redactSecrets(text: string): string {
	return text
		.replace(URL_USERINFO_PATTERN, '$1***@')
		.replace(FULL_URL_PATTERN, maskFullUrl)
		.replace(AUTH_HEADER_PATTERN, '$1***')
		.replace(AUTH_SCHEME_PATTERN, '$1 ***')
		.replace(API_KEY_PATTERN, 'cttak_***')
		.replace(EMAIL_PATTERN, (_match, first: string, _rest: string, domain: string) => `${first}***@${domain}`)
		.replace(HOME_PATH_PATTERN, '/$1/***')
		.replace(WINDOWS_HOME_PATTERN, '$1\\***')
		.replace(QUERY_SECRET_PATTERN, '$1***')
		.replace(KEY_VALUE_SECRET_PATTERN, maskKeyValue)
		.replace(LABELED_IDENTIFIER_PATTERN, maskKeyValue)
		.replace(BARE_UUID_PATTERN, maskBareUuid);
}
