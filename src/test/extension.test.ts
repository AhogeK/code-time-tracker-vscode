import * as assert from 'assert';
import * as vscode from 'vscode';

const SHOW_LOG_COMMAND = 'code-time-tracker-vscode.showLog';

suite('Extension Test Suite', () => {
	test('should register and execute the showLog command when the extension activates', async () => {
		await vscode.commands.executeCommand(SHOW_LOG_COMMAND);
		const commands = await vscode.commands.getCommands(true);
		assert.ok(commands.includes(SHOW_LOG_COMMAND));
	});
});
