import * as assert from 'assert';
import { escapeHtml } from '../ui/statistics-html';
import { buildSettingsHtml } from '../ui/settings-html';

suite('Settings webview HTML', () => {
	test('should emit the exact strict CSP and nonce-bound local assets', () => {
		const html = buildSettingsHtml({
			cspSource: 'https://webview.test',
			nonce: 'abc123_-XYZ',
			scriptUri: 'https://webview.test/dist/webview/settings.js',
			styleUri: 'https://webview.test/dist/webview/settings.css',
		});
		const expectedCsp =
			"default-src 'none'; base-uri 'none'; form-action 'none'; style-src https://webview.test; script-src 'nonce-abc123_-XYZ'";
		assert.ok(html.includes(`content="${escapeHtml(expectedCsp)}"`));
		assert.ok(html.includes('<script nonce="abc123_-XYZ" src="https://webview.test/dist/webview/settings.js"></script>'));
		assert.ok(html.includes('<link rel="stylesheet" href="https://webview.test/dist/webview/settings.css">'));
		assert.ok(html.includes('<div id="status" role="status" aria-live="polite"></div>'));
		assert.ok(html.includes('<div id="settings-root"></div>'));
		assert.ok(html.includes('<title>Code Time Tracker Settings</title>'));
		assert.strictEqual(html.split('abc123_-XYZ').length - 1, 2);
	});

	test('should never include unsafe directives, inline script bodies or remote defaults', () => {
		const html = buildSettingsHtml({
			cspSource: 'https://webview.test',
			nonce: 'n',
			scriptUri: 'https://webview.test/settings.js',
			styleUri: 'https://webview.test/settings.css',
		});
		assert.ok(!html.includes('unsafe-inline'));
		assert.ok(!html.includes('unsafe-eval'));
		assert.ok(!html.includes('data:'));
		assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html));
		assert.strictEqual((html.match(/<script\b/g) ?? []).length, 1);
	});

	test('should escape interpolated attributes and title text', () => {
		const html = buildSettingsHtml({
			cspSource: 'https://webview.test"><img src=x>',
			nonce: 'n" onload="x',
			scriptUri: 'https://webview.test/s.js?a=1&b="2"',
			styleUri: 'https://webview.test/s.css',
			title: '<b>Title</b> & "quotes"',
		});
		assert.ok(!html.includes('<img src=x>'));
		assert.ok(!html.includes('<b>Title</b>'));
		assert.ok(html.includes('&lt;b&gt;Title&lt;/b&gt; &amp; &quot;quotes&quot;'));
		assert.ok(html.includes('&amp;b=&quot;2&quot;'));
		assert.ok(html.includes('n&quot; onload=&quot;x'));
	});
});
