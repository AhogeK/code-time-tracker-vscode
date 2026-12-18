import { languageToken, lookupLanguage } from '../language/language-vocabulary';

/**
 * Display-only mapping for VS Code language identifiers the server vocabulary does not know yet.
 * Each target must be a canonical vocabulary name or `Other`. Stored and pushed values are never
 * rewritten; this table only decides the bucket a local statistics view shows.
 *
 * The gaps are tracked in `.omp/requirements/language-vocabulary-vscode/requirement.md`; once
 * ctt-server ships the same entries this table can be retired.
 */
export const VSCODE_LANGUAGE_DISPLAY_MAP: ReadonlyMap<string, string> = new Map([
	['plaintext', 'Text'],
	['notebook', 'Other'],
	['scminput', 'Other'],
]);

/**
 * Turns a raw language identifier into the local display bucket.
 *
 * The server mirror runs first; the VS Code display map is consulted only when the vocabulary
 * outcome is `unknown` (blank, non-language and canonical results are never remapped).
 */
export function normalizeDisplayLanguage(raw: string | null | undefined): string {
	const result = lookupLanguage(raw);
	if (raw === null || raw === undefined || result.kind !== 'unknown') {
		return result.name;
	}
	return VSCODE_LANGUAGE_DISPLAY_MAP.get(languageToken(raw)) ?? result.name;
}
