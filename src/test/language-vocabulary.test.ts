import * as assert from 'assert';
import vocabulary from '../language/vocabulary.json';
import {
	OTHER_LANGUAGE,
	createLanguageNormalizer,
	languageToken,
	normalizeLanguage,
} from '../language/language-vocabulary';

suite('Language vocabulary mirror', () => {
	test('should mirror server strip and case-folding for canonical and alias values', () => {
		assert.strictEqual(normalizeLanguage('Kotlin'), 'Kotlin');
		assert.strictEqual(normalizeLanguage('kotlin'), 'Kotlin');
		assert.strictEqual(normalizeLanguage('KOTLIN'), 'Kotlin');
		assert.strictEqual(normalizeLanguage('  Kotlin  '), 'Kotlin');
		assert.strictEqual(normalizeLanguage('kotlin/native def'), 'Kotlin');
		assert.strictEqual(normalizeLanguage('typescript'), 'TypeScript');
		assert.strictEqual(normalizeLanguage('JavaScript'), 'JavaScript');
	});

	test('should collapse known non-languages to Other', () => {
		assert.strictEqual(normalizeLanguage('textmate'), OTHER_LANGUAGE);
		assert.strictEqual(normalizeLanguage('TEXTMATE'), OTHER_LANGUAGE);
		assert.strictEqual(normalizeLanguage('git-commit'), OTHER_LANGUAGE);
	});

	test('should preserve unknown values verbatim', () => {
		assert.strictEqual(normalizeLanguage('MyUnknownLang'), 'MyUnknownLang');
		assert.strictEqual(normalizeLanguage('custom-lang'), 'custom-lang');
		assert.strictEqual(normalizeLanguage('plaintext'), 'plaintext');
		assert.strictEqual(normalizeLanguage('notebook'), 'notebook');
		assert.strictEqual(normalizeLanguage('scminput'), 'scminput');
	});

	test('should map blank and missing values to an empty name', () => {
		assert.strictEqual(normalizeLanguage(null), '');
		assert.strictEqual(normalizeLanguage(undefined), '');
		assert.strictEqual(normalizeLanguage(''), '');
		assert.strictEqual(normalizeLanguage('   '), '');
	});

	test('should mirror Java strip semantics: NBSP and U+2007 are not stripped', () => {
		assert.strictEqual(languageToken('\u00A0Kotlin\u00A0'), '\u00A0kotlin\u00A0');
		assert.strictEqual(normalizeLanguage('\u00A0Kotlin\u00A0'), '\u00A0Kotlin\u00A0');
		assert.strictEqual(languageToken('\u2007Kotlin'), '\u2007kotlin');
		// Java isWhitespace control separators and the regular space are stripped.
		assert.strictEqual(languageToken('\u001F Kotlin \t'), 'kotlin');
		assert.strictEqual(normalizeLanguage('\t Kotlin \u001F'), 'Kotlin');
	});

	test('should have no dangling aliases in vocabulary v2', () => {
		const normalizer = createLanguageNormalizer(vocabulary);
		assert.strictEqual(normalizer.version, 2);
		assert.deepStrictEqual(normalizer.danglingAliases, []);
	});

	test('should skip a dangling alias while still loading the vocabulary', () => {
		const normalizer = createLanguageNormalizer({
			version: 2,
			canonical: { Kotlin: 'programming' },
			aliases: { 'bad alias': 'Missing Language' },
			nonLanguages: [],
		});
		assert.deepStrictEqual(normalizer.danglingAliases, ['bad alias']);
		assert.strictEqual(normalizer.normalize('bad alias'), 'bad alias');
	});
});
