import vocabulary from './vocabulary.json';

/** Canonical bucket for identifiers the vocabulary knows to be non-languages. */
export const OTHER_LANGUAGE = 'Other';

export interface VocabularyFile {
	readonly version: number;
	readonly canonical: Readonly<Record<string, string>>;
	readonly aliases: Readonly<Record<string, string>>;
	readonly nonLanguages: readonly string[];
}

export type LanguageKind = 'blank' | 'non-language' | 'canonical' | 'unknown';

/** Result of looking a raw identifier up in the vocabulary. */
export interface LanguageLookup {
	/** Canonical name, `Other`, `''` for blank input, or the raw value for unknown input. */
	readonly name: string;
	readonly kind: LanguageKind;
}

export interface LanguageNormalizer {
	readonly version: number;
	/** Aliases whose canonical target does not exist in the vocabulary (skipped). */
	readonly danglingAliases: readonly string[];
	/** Looks up a raw IDE language identifier the same way ctt-server does. */
	lookup(raw: string | null | undefined): LanguageLookup;
	/** Returns only the normalized name (server-compatible string result). */
	normalize(raw: string | null | undefined): string;
}

/**
 * Exact mirror of Java `Character.isWhitespace` used by the server's `String.strip()` and the
 * plugin's `trim { Character.isWhitespace(it) }`. JavaScript `trim()` also strips NBSP, U+2007 and
 * BOM, which the server keeps; folding those would bucket a value differently from the web UI.
 */
const JAVA_WHITESPACE_CLASS =
	'\\t\\n\\u000B\\f\\r\\u001C-\\u001F \\u1680\\u2000-\\u2006\\u2008-\\u200A\\u2028\\u2029\\u205F\\u3000';
const JAVA_STRIP_PATTERN = new RegExp(
	`^[${JAVA_WHITESPACE_CLASS}]+|[${JAVA_WHITESPACE_CLASS}]+$`,
	'g',
);

function stripJavaWhitespace(value: string): string {
	return value.replace(JAVA_STRIP_PATTERN, '');
}

/** Strips Java whitespace and case-folds, mirroring the server's token normalization. */
export function languageToken(value: string): string {
	return stripJavaWhitespace(value).toLowerCase();
}

/**
 * Builds a language normalizer from a vocabulary file.
 *
 * Matching mirrors ctt-server `LanguageVocabulary.normalize`: strip (Java whitespace), case-fold,
 * non-language → Other, canonical/alias → canonical name, anything else preserved verbatim.
 * This module is the server mirror only; display-only mappings live in `src/stats/`.
 */
export function createLanguageNormalizer(file: VocabularyFile): LanguageNormalizer {
	const index = new Map<string, string>();
	for (const name of Object.keys(file.canonical)) {
		const token = languageToken(name);
		if (!index.has(token)) {
			index.set(token, name);
		}
	}
	const danglingAliases: string[] = [];
	for (const [alias, target] of Object.entries(file.aliases)) {
		const canonical = index.get(languageToken(target));
		if (canonical === undefined) {
			danglingAliases.push(alias);
			continue;
		}
		const token = languageToken(alias);
		if (!index.has(token)) {
			index.set(token, canonical);
		}
	}
	const nonLanguages = new Set(file.nonLanguages.map((value) => languageToken(value)));

	function lookup(raw: string | null | undefined): LanguageLookup {
		if (raw === null || raw === undefined) {
			return { name: '', kind: 'blank' };
		}
		const token = languageToken(raw);
		if (token.length === 0) {
			return { name: '', kind: 'blank' };
		}
		if (nonLanguages.has(token)) {
			return { name: OTHER_LANGUAGE, kind: 'non-language' };
		}
		const canonical = index.get(token);
		if (canonical !== undefined) {
			return { name: canonical, kind: 'canonical' };
		}
		return { name: raw, kind: 'unknown' };
	}

	return {
		version: file.version,
		danglingAliases,
		lookup,
		normalize(raw: string | null | undefined): string {
			return lookup(raw).name;
		},
	};
}

const defaultNormalizer = createLanguageNormalizer(vocabulary as VocabularyFile);

/** Looks up one raw language identifier exactly like the ctt-server vocabulary. */
export function lookupLanguage(raw: string | null | undefined): LanguageLookup {
	return defaultNormalizer.lookup(raw);
}

/** Normalizes one raw language identifier exactly like the ctt-server vocabulary. */
export function normalizeLanguage(raw: string | null | undefined): string {
	return defaultNormalizer.normalize(raw);
}
