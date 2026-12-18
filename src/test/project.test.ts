import * as assert from 'assert';
import * as path from 'path';
import { resolveProject, sanitizeProjectName } from '../tracking/project';

suite('Tracking project resolution', () => {
	test('should use the workspace folder key and name when the file is inside one', () => {
		const filePath = path.join(path.sep, 'work', 'repo', 'src', 'index.ts');
		const result = resolveProject({ key: 'file:///work/repo', name: 'repo' }, filePath);
		assert.deepStrictEqual(result, { projectKey: 'file:///work/repo', projectName: 'repo' });
	});

	test('should fall back to the parent directory when outside any workspace folder', () => {
		const dir = path.join(path.sep, 'tmp', 'solo');
		const filePath = path.join(dir, 'main.ts');
		const result = resolveProject(undefined, filePath);
		assert.deepStrictEqual(result, { projectKey: dir, projectName: 'solo' });
	});

	test('should sanitize a user-controlled project name', () => {
		assert.strictEqual(sanitizeProjectName('my project'), 'my project');
		assert.strictEqual(sanitizeProjectName('bad\u0000name\u001f'), 'badname');
		assert.strictEqual(sanitizeProjectName('x'.repeat(400)).length, 255);
	});

	test('should fall back to Unknown when the parent directory name is empty', () => {
		const result = resolveProject(undefined, path.sep);
		assert.strictEqual(result.projectName, 'Unknown');
	});
});
