import * as assert from 'assert';
import { buildStatisticsHtml, escapeHtml } from '../ui/statistics-html';

suite('Statistics webview HTML', () => {
	test('should emit the exact strict CSP and nonce-bound local assets', () => {
		const html = buildStatisticsHtml({
			cspSource: 'https://webview.test',
			nonce: 'abc123_-XYZ',
			scriptUri: 'https://webview.test/dist/webview/main.js',
			styleUri: 'https://webview.test/dist/webview/main.css',
		});
		const expectedCsp =
			"default-src 'none'; base-uri 'none'; form-action 'none'; style-src https://webview.test; script-src 'nonce-abc123_-XYZ'";
		assert.ok(html.includes(`content="${escapeHtml(expectedCsp)}"`));
		assert.ok(html.includes(`<script nonce="abc123_-XYZ" src="https://webview.test/dist/webview/main.js"></script>`));
		assert.ok(html.includes('<link rel="stylesheet" href="https://webview.test/dist/webview/main.css">'));
		assert.ok(html.includes('<div id="status" role="status" aria-live="polite"></div>'));
		assert.ok(html.includes('<div id="content"></div>'));
		assert.ok(html.includes('<meta charset="UTF-8">'));
		// The nonce appears in the escaped CSP directive and in the script element attribute.
		assert.strictEqual(html.split('abc123_-XYZ').length - 1, 2);
	});

	test('should never include unsafe directives, inline script bodies or remote defaults', () => {
		const html = buildStatisticsHtml({
			cspSource: 'https://webview.test',
			nonce: 'n',
			scriptUri: 'https://webview.test/a.js',
			styleUri: 'https://webview.test/a.css',
		});
		assert.ok(!html.includes('unsafe-inline'));
		assert.ok(!html.includes('unsafe-eval'));
		assert.ok(!html.includes('data:'));
		assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html));
		assert.ok(!html.includes('http://'));
		assert.strictEqual((html.match(/<script\b/g) ?? []).length, 1);
	});

	test('should escape interpolated attributes and title text', () => {
		const html = buildStatisticsHtml({
			cspSource: 'https://webview.test"><img src=x>',
			nonce: 'n" onload="x',
			scriptUri: 'https://webview.test/a.js?a=1&b="2"',
			styleUri: 'https://webview.test/a.css',
			title: '<b>Title</b> & "quotes"',
		});
		assert.ok(!html.includes('<img src=x>'));
		assert.ok(!html.includes('<b>Title</b>'));
		assert.ok(html.includes('&lt;b&gt;Title&lt;/b&gt; &amp; &quot;quotes&quot;'));
		assert.ok(html.includes('&amp;b=&quot;2&quot;'));
		assert.ok(html.includes('n&quot; onload=&quot;x'));
		assert.strictEqual(escapeHtml(`<>&"'`), '&lt;&gt;&amp;&quot;&#39;');
	});
});
