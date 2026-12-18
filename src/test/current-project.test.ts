import * as assert from 'assert';
import { projectNameForDocument, resolveProjectNameForEditor } from '../ui/current-project';

suite('Current project resolution', () => {
	test('should reject non-file and untitled documents', () => {
		assert.strictEqual(
			projectNameForDocument(
				{ scheme: 'untitled', isUntitled: true, fsPath: '/tmp/Untitled-1' },
				undefined,
			),
			undefined,
		);
		assert.strictEqual(
			projectNameForDocument({ scheme: 'vscode-remote', isUntitled: false, fsPath: '/work/app/file.ts' }, undefined),
			undefined,
		);
		assert.strictEqual(
			projectNameForDocument({ scheme: 'output', isUntitled: false, fsPath: '/tmp/out' }, undefined),
			undefined,
		);
	});

	test('should resolve the workspace folder name or the parent directory basename', () => {
		assert.strictEqual(
			projectNameForDocument(
				{ scheme: 'file', isUntitled: false, fsPath: '/work/app/file.ts' },
				{ key: 'file:///work/app', name: 'my-app' },
			),
			'my-app',
		);
		assert.strictEqual(
			projectNameForDocument(
				{ scheme: 'file', isUntitled: false, fsPath: '/work/no-workspace/file.ts' },
				undefined,
			),
			'no-workspace',
		);
		assert.strictEqual(
			projectNameForDocument(
				{ scheme: 'file', isUntitled: false, fsPath: '/work/app/file.ts' },
				{ key: 'file:///work/app', name: 'bad\u0000name ' },
			),
			'badname',
		);
	});

	test('should return undefined when no editor exists', () => {
		assert.strictEqual(resolveProjectNameForEditor(undefined), undefined);
	});
});
