import { escapeHtml } from './statistics-html';

export interface SettingsHtmlOptions {
	readonly cspSource: string;
	readonly nonce: string;
	readonly scriptUri: string;
	readonly styleUri: string;
	readonly title?: string;
}

/**
 * Builds the settings webview document with the same strict CSP as the statistics panel: no
 * remote origins, no inline scripts or styles, one nonce-bound local script and stylesheet, and
 * empty root containers so all controls are built with DOM APIs.
 */
export function buildSettingsHtml(options: SettingsHtmlOptions): string {
	const title = escapeHtml(options.title ?? 'Code Time Tracker Settings');
	const csp = [
		"default-src 'none'",
		"base-uri 'none'",
		"form-action 'none'",
		`style-src ${options.cspSource}`,
		`script-src 'nonce-${options.nonce}'`,
	].join('; ');
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title>
<link rel="stylesheet" href="${escapeHtml(options.styleUri)}">
</head>
<body>
<div id="app">
<div id="status" role="status" aria-live="polite"></div>
<div id="settings-root"></div>
</div>
<script nonce="${escapeHtml(options.nonce)}" src="${escapeHtml(options.scriptUri)}"></script>
</body>
</html>`;
}
