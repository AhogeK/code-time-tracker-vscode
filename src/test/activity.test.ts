import * as assert from 'assert';
import { classifyDocument, isMeaningfulChange } from '../tracking/activity';

suite('Tracking document activity', () => {
	test('should only treat actual text insertions or deletions as meaningful changes', () => {
		assert.strictEqual(isMeaningfulChange([]), false);
		assert.strictEqual(isMeaningfulChange([{ text: '', rangeLength: 0 }]), false);
		assert.strictEqual(isMeaningfulChange([{ text: 'a', rangeLength: 0 }]), true);
		assert.strictEqual(isMeaningfulChange([{ text: '', rangeLength: 2 }]), true);
		assert.strictEqual(
			isMeaningfulChange([
				{ text: '', rangeLength: 0 },
				{ text: 'x', rangeLength: 0 },
			]),
			true,
		);
	});

	test('should classify local writable documents as trackable', () => {
		const result = classifyDocument(
			{ scheme: 'file', isUntitled: false, isClosed: false, languageId: 'typescript' },
			true,
		);
		assert.strictEqual(result, 'trackable');
	});

	test('should reject non-file, untitled, closed and read-only documents', () => {
		assert.strictEqual(
			classifyDocument({ scheme: 'untitled', isUntitled: true, isClosed: false, languageId: 'plaintext' }, true),
			'untitled',
		);
		assert.strictEqual(
			classifyDocument({ scheme: 'output', isUntitled: false, isClosed: false, languageId: 'plaintext' }, true),
			'non-local',
		);
		assert.strictEqual(
			classifyDocument({ scheme: 'file', isUntitled: false, isClosed: true, languageId: 'typescript' }, true),
			'closed',
		);
		assert.strictEqual(
			classifyDocument({ scheme: 'file', isUntitled: false, isClosed: false, languageId: 'typescript' }, false),
			'read-only',
		);
	});
});
