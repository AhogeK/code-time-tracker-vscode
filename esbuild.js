const esbuild = require("esbuild");

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/**
 * @type {import('esbuild').Plugin}
 */
const esbuildProblemMatcherPlugin = {
	name: 'esbuild-problem-matcher',

	setup(build) {
		build.onStart(() => {
			console.log('[watch] build started');
		});
		build.onEnd((result) => {
			result.errors.forEach(({ text, location }) => {
				console.error(`✘ [ERROR] ${text}`);
				console.error(`    ${location.file}:${location.line}:${location.column}:`);
			});
			console.log('[watch] build finished');
		});
	},
};

const sharedOptions = {
	bundle: true,
	minify: production,
	sourcemap: !production,
	sourcesContent: false,
	logLevel: 'silent',
	plugins: [esbuildProblemMatcherPlugin],
};

async function main() {
	const nodeContext = await esbuild.context({
		...sharedOptions,
		entryPoints: {
			extension: 'src/extension.ts',
			'storage-worker': 'src/storage/worker.ts',
			'data-transfer-worker': 'src/import-export/worker.ts',
		},
		format: 'cjs',
		platform: 'node',
		outdir: 'dist',
		entryNames: '[name]',
		external: ['vscode'],
	});
	const webviewContext = await esbuild.context({
		...sharedOptions,
		entryPoints: {
			main: 'src/webview/main.ts',
			settings: 'src/webview/settings.ts',
		},
		format: 'iife',
		platform: 'browser',
		outdir: 'dist/webview',
		entryNames: '[name]',
	});
	if (watch) {
		await Promise.all([nodeContext.watch(), webviewContext.watch()]);
	} else {
		await Promise.all([nodeContext.rebuild(), webviewContext.rebuild()]);
		await Promise.all([nodeContext.dispose(), webviewContext.dispose()]);
	}
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
