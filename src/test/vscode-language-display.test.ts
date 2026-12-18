import * as assert from 'assert';
import vocabulary from '../language/vocabulary.json';
import { OTHER_LANGUAGE, normalizeLanguage } from '../language/language-vocabulary';
import {
	VSCODE_LANGUAGE_DISPLAY_MAP,
	normalizeDisplayLanguage,
} from '../stats/vscode-language-display';
import { VSCODE_LANGUAGE_MATRIX } from './vscode-language-matrix';

suite('VS Code language display map', () => {
	test('should apply the display map only to values the vocabulary does not know', () => {
		assert.strictEqual(normalizeDisplayLanguage('plaintext'), 'Text');
		assert.strictEqual(normalizeDisplayLanguage('notebook'), OTHER_LANGUAGE);
		assert.strictEqual(normalizeDisplayLanguage('scminput'), OTHER_LANGUAGE);
		// Values the vocabulary already knows go through the mirror unchanged.
		assert.strictEqual(normalizeDisplayLanguage('Text'), 'Text');
		assert.strictEqual(normalizeDisplayLanguage('Markdown'), 'Markdown');
		assert.strictEqual(normalizeDisplayLanguage('kotlin'), 'Kotlin');
	});

	test('should keep every display-map target within the vocabulary or Other', () => {
		const canonical = new Set(Object.keys(vocabulary.canonical));
		for (const [source, target] of VSCODE_LANGUAGE_DISPLAY_MAP) {
			assert.ok(
				target === OTHER_LANGUAGE || canonical.has(target),
				`${source} maps to unknown canonical ${target}`,
			);
		}
	});

	test('should never rewrite stored or pushed values', () => {
		// The server mirror itself (the path storage/sync uses) leaves unmatched ids raw.
		for (const id of ['plaintext', 'notebook', 'scminput', 'MyCustomLang']) {
			assert.strictEqual(normalizeLanguage(id), id);
		}
	});

	test('should classify every VS Code built-in language in the audit matrix', () => {
		assert.strictEqual(VSCODE_LANGUAGE_MATRIX.length, 78);
		const canonical = new Set(Object.keys(vocabulary.canonical));
		for (const entry of VSCODE_LANGUAGE_MATRIX) {
			const bucket = normalizeDisplayLanguage(entry.id);
			assert.strictEqual(bucket, entry.bucket, entry.id);
			if (entry.vocabulary === 'hit') {
				assert.ok(canonical.has(entry.bucket), `${entry.id} should map to a canonical name`);
			} else if (entry.vocabulary === 'non-language') {
				assert.strictEqual(entry.bucket, OTHER_LANGUAGE, entry.id);
			}
		}
	});

	test('should place VS Code and JetBrains spellings of one language into one bucket', () => {
		const pairs: readonly (readonly [string, string])[] = [
			['kotlin', 'Kotlin'],
			['typescript', 'TypeScript'],
			['cpp', 'C++'],
			['csharp', 'C#'],
			['shellscript', 'Shell'],
			['properties', 'Java Properties'],
			['typescriptreact', 'TSX'],
			['plaintext', 'Text'],
		];
		for (const [vscodeId, jetbrainsName] of pairs) {
			assert.strictEqual(
				normalizeDisplayLanguage(vscodeId),
				normalizeDisplayLanguage(jetbrainsName),
				`${vscodeId} vs ${jetbrainsName}`,
			);
		}
	});
});
