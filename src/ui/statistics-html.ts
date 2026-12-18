export interface StatisticsHtmlOptions {
	readonly cspSource: string;
	readonly nonce: string;
	readonly scriptUri: string;
	readonly styleUri: string;
	readonly title?: string;
}

/** Escapes text for use inside an HTML attribute or text node. */
export function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

/**
 * Builds the statistics webview document. Security-relevant properties:
 * - strict CSP: no remote origins, no inline/unsafe scripts or styles, no images;
 * - one nonce-bound local script, one local stylesheet, no inline data or markup injected;
 * - persistent `#status` live region and empty root containers so all data is rendered via DOM APIs.
 */
export function buildStatisticsHtml(options: StatisticsHtmlOptions): string {
	const title = escapeHtml(options.title ?? 'Code Time Tracker Statistics');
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
<div id="content"></div>
</div>
<script nonce="${escapeHtml(options.nonce)}" src="${escapeHtml(options.scriptUri)}"></script>
</body>
</html>`;
}
