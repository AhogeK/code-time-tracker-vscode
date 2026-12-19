import * as assert from 'assert';
import { AppError } from '../common/errors';
import type { StatsSnapshot } from '../stats/models';
import type { OwnerScope } from '../storage/models';
import { escapeHtml } from '../ui/statistics-html';
import type { PanelSurface, StatisticsPanelControllerOptions } from '../ui/statistics-panel';
import { StatisticsPanelController } from '../ui/statistics-panel';
import type { ExtensionToWebviewMessage } from '../webview/protocol';

const OWNER: OwnerScope = { kind: 'unbound' };

function snapshotWithTotal(total: number): StatsSnapshot {
	const daily = (count: number, start: number) =>
		Array.from({ length: count }, (_, index) => {
			const date = new Date(Date.UTC(2024, 11, start + index));
			const pad = (value: number): string => String(value).padStart(2, '0');
			return {
				date: `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`,
				seconds: 0,
			};
		});
	return {
		summary: { today: 0, dailyAverage: 0, thisWeek: 0, thisMonth: 0, thisYear: 0, total },
		yearlyActivity: { daily: daily(366, 10), activeDays: 0, streaks: { current: 0, max: 0 } },
		recentActivity: { daily: daily(30, 342), totalSeconds: 0 },
		weekHour: { points: [], weekdayCounts: [] },
		hourly: {
			hours: Array.from({ length: 24 }, (_, hour) => ({ hour, averageSeconds: 0 })),
			activeDays: 0,
		},
		languages: [],
		projects: [],
		timeOfDay: [],
	};
}

class FakeSurface implements PanelSurface {
	readonly cspSource = 'https://webview.test';
	readonly scriptUri = 'https://webview.test/dist/webview/main.js';
	readonly styleUri = 'https://webview.test/dist/webview/main.css';
	html = '';
	readonly messages: ExtensionToWebviewMessage[] = [];
	revealed = 0;
	disposed = 0;
	private messageListener: ((raw: unknown) => void) | undefined;
	private disposeListener: (() => void) | undefined;

	setHtml(html: string): void {
		this.html = html;
	}
	postMessage(message: ExtensionToWebviewMessage): void {
		this.messages.push(message);
	}
	onDidReceiveMessage(listener: (raw: unknown) => void): { dispose(): void } {
		this.messageListener = listener;
		return {
			dispose: () => {
				this.messageListener = undefined;
			},
		};
	}
	onDidDispose(listener: () => void): { dispose(): void } {
		this.disposeListener = listener;
		return {
			dispose: () => {
				this.disposeListener = undefined;
			},
		};
	}
	reveal(): void {
		this.revealed += 1;
	}
	dispose(): void {
		this.disposed += 1;
		this.disposeListener?.();
	}
	emitMessage(raw: unknown): void {
		this.messageListener?.(raw);
	}
	closeByUser(): void {
		this.disposeListener?.();
	}
}

interface PendingView {
	readonly resolve: (value: { snapshot: StatsSnapshot; generatedAtMs: number }) => void;
	readonly reject: (reason?: unknown) => void;
	readonly promise: Promise<{ snapshot: StatsSnapshot; generatedAtMs: number }>;
}

function pendingView(): PendingView {
	const state: {
		resolve?: (value: { snapshot: StatsSnapshot; generatedAtMs: number }) => void;
		reject?: (reason?: unknown) => void;
	} = {};
	const promise = new Promise<{ snapshot: StatsSnapshot; generatedAtMs: number }>((resolve, reject) => {
		state.resolve = resolve;
		state.reject = reject;
	});
	return {
		promise,
		resolve: (value) => {
			state.resolve?.(value);
		},
		reject: (reason) => {
			state.reject?.(reason);
		},
	};
}

async function flushMicrotasks(): Promise<void> {
	await Promise.resolve();
	await Promise.resolve();
}

function setup(overrides: Partial<StatisticsPanelControllerOptions> = {}): {
	controller: StatisticsPanelController;
	surfaces: FakeSurface[];
	requests: { owner: OwnerScope; projectName: string | undefined }[];
	pending: PendingView[];
	debugMessages: string[];
} {
	const surfaces: FakeSurface[] = [];
	const requests: { owner: OwnerScope; projectName: string | undefined }[] = [];
	const pending: PendingView[] = [];
	const debugMessages: string[] = [];
	const options: StatisticsPanelControllerOptions = {
		createSurface: () => {
			const surface = new FakeSurface();
			surfaces.push(surface);
			return surface;
		},
		provider: {
			viewSnapshot: (owner, projectName) => {
				requests.push({ owner, projectName });
				const deferred = pendingView();
				pending.push(deferred);
				return deferred.promise;
			},
		},
		owner: () => OWNER,
		onDebug: (message) => debugMessages.push(message),
		nonceFactory: () => 'fixed-nonce_123',
		...overrides,
	};
	return { controller: new StatisticsPanelController(options), surfaces, requests, pending, debugMessages };
}

suite('Statistics panel controller', () => {
	test('should build a CSP document and load only after the webview is ready', async () => {
		const { controller, surfaces, requests, pending } = setup();
		controller.show();
		assert.strictEqual(surfaces.length, 1);
		const surface = surfaces[0];
		assert.ok(surface.html.includes(escapeHtml("default-src 'none'; base-uri 'none'; form-action 'none';")));
		assert.ok(surface.html.includes(escapeHtml("script-src 'nonce-fixed-nonce_123'")));
		assert.ok(surface.html.includes('src="https://webview.test/dist/webview/main.js"'));
		assert.ok(surface.html.includes('href="https://webview.test/dist/webview/main.css"'));
		assert.strictEqual(requests.length, 0);

		surface.emitMessage({ type: 'ready' });
		assert.strictEqual(requests.length, 1);
		assert.deepStrictEqual(requests[0], { owner: OWNER, projectName: undefined });
		assert.deepStrictEqual(surface.messages, [{ type: 'loading' }]);

		pending[0].resolve({ snapshot: snapshotWithTotal(42), generatedAtMs: 1_700_000_000_000 });
		await flushMicrotasks();
		assert.strictEqual(surface.messages.length, 2);
		assert.strictEqual(surface.messages[1].type, 'snapshot');
		if (surface.messages[1].type === 'snapshot') {
			assert.strictEqual(surface.messages[1].snapshot.summary.total, 42);
			assert.strictEqual(surface.messages[1].generatedAtMs, 1_700_000_000_000);
		}
		controller.dispose();
	});

	test('should coalesce refresh while in flight and drop stale results', async () => {
		const { controller, surfaces, requests, pending } = setup();
		controller.show();
		const surface = surfaces[0];
		surface.emitMessage({ type: 'ready' });
		surface.emitMessage({ type: 'refresh' });
		assert.strictEqual(requests.length, 1);
		assert.strictEqual(surface.messages.filter((message) => message.type === 'loading').length, 2);

		pending[0].resolve({ snapshot: snapshotWithTotal(1), generatedAtMs: 10 });
		await flushMicrotasks();
		assert.strictEqual(requests.length, 2);
		assert.strictEqual(surface.messages.some((message) => message.type === 'snapshot'), false);

		pending[1].resolve({ snapshot: snapshotWithTotal(2), generatedAtMs: 20 });
		await flushMicrotasks();
		const snapshots = surface.messages.filter((message) => message.type === 'snapshot');
		assert.strictEqual(snapshots.length, 1);
		if (snapshots[0].type === 'snapshot') {
			assert.strictEqual(snapshots[0].snapshot.summary.total, 2);
			assert.strictEqual(snapshots[0].generatedAtMs, 20);
		}
		controller.dispose();
	});

	test('should reveal an existing panel and reload it', async () => {
		const { controller, surfaces, requests, pending } = setup();
		controller.show();
		const surface = surfaces[0];
		controller.show();
		assert.strictEqual(surfaces.length, 1);
		assert.strictEqual(surface.revealed, 1);
		assert.strictEqual(surface.messages.filter((message) => message.type === 'loading').length, 1);
		surface.emitMessage({ type: 'ready' });
		assert.strictEqual(requests.length, 1);
		pending[0].resolve({ snapshot: snapshotWithTotal(0), generatedAtMs: 5 });
		await flushMicrotasks();
		controller.dispose();
	});

	test('should create a fresh panel after the user closes the previous one', async () => {
		const { controller, surfaces, pending } = setup();
		controller.show();
		const first = surfaces[0];
		first.emitMessage({ type: 'ready' });
		first.closeByUser();
		controller.show();
		assert.strictEqual(surfaces.length, 2);
		const second = surfaces[1];
		assert.ok(second.html.includes('nonce-fixed-nonce_123'));
		second.emitMessage({ type: 'ready' });
		pending[0].resolve({ snapshot: snapshotWithTotal(6), generatedAtMs: 1 });
		pending[1].resolve({ snapshot: snapshotWithTotal(7), generatedAtMs: 2 });
		await flushMicrotasks();
		assert.strictEqual(first.messages.some((message) => message.type === 'snapshot'), false);
		assert.ok(second.messages.some((message) => message.type === 'snapshot'));
		controller.dispose();
	});

	test('should convert failures to fixed public error messages without leaking details', async () => {
		const { controller, surfaces, pending } = setup();
		controller.show();
		const surface = surfaces[0];
		surface.emitMessage({ type: 'ready' });
		pending[0].reject(
			new AppError({
				code: 'DATABASE_ERROR',
				message: 'failed reading /tmp/private/coding_data.db token=leaked-token',
			}),
		);
		await flushMicrotasks();
		const error = surface.messages.find((message) => message.type === 'error');
		assert.deepStrictEqual(error, {
			type: 'error',
			code: 'DATABASE_ERROR',
			message: 'The shared database could not be read.',
		});
		controller.dispose();
	});

	test('should ignore malformed webview messages and log without their content', async () => {
		const { controller, surfaces, requests, debugMessages } = setup();
		controller.show();
		const surface = surfaces[0];
		surface.emitMessage({ type: 'ready', extra: true });
		surface.emitMessage({ type: 'evil' });
		surface.emitMessage(null);
		assert.strictEqual(requests.length, 0);
		assert.strictEqual(debugMessages.length, 3);
		assert.ok(debugMessages.every((message) => !message.includes('evil')));
		controller.dispose();
	});

	test('should filter the provider call and echo the filter in the snapshot', async () => {
		const { controller, surfaces, requests, pending } = setup();
		controller.show();
		const surface = surfaces[0];
		surface.emitMessage({ type: 'filter', projectName: 'alpha' });
		assert.strictEqual(requests.length, 1);
		assert.deepStrictEqual(requests[0], { owner: OWNER, projectName: 'alpha' });

		pending[0].resolve({ snapshot: snapshotWithTotal(3), generatedAtMs: 7 });
		await flushMicrotasks();
		const snapshots = surface.messages.filter((message) => message.type === 'snapshot');
		assert.strictEqual(snapshots.length, 1);
		if (snapshots[0].type === 'snapshot') {
			assert.strictEqual(snapshots[0].projectName, 'alpha');
			assert.strictEqual(snapshots[0].snapshot.summary.total, 3);
		}
		controller.dispose();
	});

	test('should keep the filter on refresh and reuse it when the webview becomes ready again', async () => {
		const { controller, surfaces, requests, pending } = setup();
		controller.show();
		const surface = surfaces[0];
		surface.emitMessage({ type: 'filter', projectName: 'alpha' });
		pending[0].resolve({ snapshot: snapshotWithTotal(1), generatedAtMs: 1 });
		await flushMicrotasks();

		surface.emitMessage({ type: 'refresh' });
		assert.strictEqual(requests.length, 2);
		assert.strictEqual(requests[1].projectName, 'alpha');
		pending[1].resolve({ snapshot: snapshotWithTotal(1), generatedAtMs: 2 });
		await flushMicrotasks();

		surface.emitMessage({ type: 'ready' });
		assert.strictEqual(requests.length, 3);
		assert.strictEqual(requests[2].projectName, 'alpha');
		controller.dispose();
	});

	test('should drop a snapshot for an outdated filter and post the rerun instead', async () => {
		const { controller, surfaces, requests, pending } = setup();
		controller.show();
		const surface = surfaces[0];
		surface.emitMessage({ type: 'ready' });
		surface.emitMessage({ type: 'filter', projectName: 'alpha' });
		assert.strictEqual(requests.length, 1);

		pending[0].resolve({ snapshot: snapshotWithTotal(1), generatedAtMs: 1 });
		await flushMicrotasks();
		assert.strictEqual(surface.messages.some((message) => message.type === 'snapshot'), false);
		assert.strictEqual(requests.length, 2);
		assert.strictEqual(requests[1].projectName, 'alpha');

		pending[1].resolve({ snapshot: snapshotWithTotal(2), generatedAtMs: 2 });
		await flushMicrotasks();
		const snapshots = surface.messages.filter((message) => message.type === 'snapshot');
		assert.strictEqual(snapshots.length, 1);
		if (snapshots[0].type === 'snapshot') {
			assert.strictEqual(snapshots[0].projectName, 'alpha');
			assert.strictEqual(snapshots[0].snapshot.summary.total, 2);
		}
		controller.dispose();
	});

	test('should post only the rerun snapshot with the latest filter when the filter changes in flight', async () => {
		const { controller, surfaces, requests, pending } = setup();
		controller.show();
		const surface = surfaces[0];
		surface.emitMessage({ type: 'filter', projectName: 'alpha' });
		surface.emitMessage({ type: 'filter', projectName: 'beta' });
		assert.strictEqual(requests.length, 1);
		assert.strictEqual(requests[0].projectName, 'alpha');

		pending[0].resolve({ snapshot: snapshotWithTotal(1), generatedAtMs: 1 });
		await flushMicrotasks();
		assert.strictEqual(surface.messages.some((message) => message.type === 'snapshot'), false);
		assert.strictEqual(requests.length, 2);
		assert.strictEqual(requests[1].projectName, 'beta');

		pending[1].resolve({ snapshot: snapshotWithTotal(2), generatedAtMs: 2 });
		await flushMicrotasks();
		const snapshots = surface.messages.filter((message) => message.type === 'snapshot');
		assert.strictEqual(snapshots.length, 1);
		if (snapshots[0].type === 'snapshot') {
			assert.strictEqual(snapshots[0].projectName, 'beta');
		}
		controller.dispose();
	});

	test('should ignore an invalid filter request and keep the current filter', async () => {
		const { controller, surfaces, requests, pending, debugMessages } = setup();
		controller.show();
		const surface = surfaces[0];
		surface.emitMessage({ type: 'filter', projectName: '' });
		surface.emitMessage({ type: 'filter', projectName: 7 });
		assert.strictEqual(requests.length, 0);
		assert.strictEqual(debugMessages.length, 2);

		surface.emitMessage({ type: 'filter', projectName: 'alpha' });
		pending[0].resolve({ snapshot: snapshotWithTotal(1), generatedAtMs: 1 });
		await flushMicrotasks();
		surface.emitMessage({ type: 'filter', projectName: 'beta' });
		assert.strictEqual(requests.length, 2);
		assert.strictEqual(requests[1].projectName, 'beta');
		controller.dispose();
	});

	test('should reset the filter when the user closes the panel', async () => {
		const { controller, surfaces, requests, pending } = setup();
		controller.show();
		const first = surfaces[0];
		first.emitMessage({ type: 'filter', projectName: 'alpha' });
		pending[0].resolve({ snapshot: snapshotWithTotal(1), generatedAtMs: 1 });
		await flushMicrotasks();

		first.closeByUser();
		controller.show();
		const second = surfaces[1];
		second.emitMessage({ type: 'ready' });
		assert.strictEqual(requests.length, 2);
		assert.strictEqual(requests[1].projectName, undefined);
		controller.dispose();
	});

	test('should dispose the surface and ignore late results after dispose', async () => {
		const { controller, surfaces, pending } = setup();
		controller.show();
		const surface = surfaces[0];
		surface.emitMessage({ type: 'ready' });
		controller.dispose();
		assert.strictEqual(surface.disposed, 1);
		pending[0].resolve({ snapshot: snapshotWithTotal(3), generatedAtMs: 1 });
		await flushMicrotasks();
		assert.strictEqual(surface.messages.some((message) => message.type === 'snapshot'), false);
		controller.dispose();
		controller.show();
		assert.strictEqual(surfaces.length, 1);
	});

	test('should generate a fresh base64url nonce for each panel when no factory is injected', () => {
		const surfaces: FakeSurface[] = [];
		const makeController = (): StatisticsPanelController =>
			new StatisticsPanelController({
				createSurface: () => {
					const surface = new FakeSurface();
					surfaces.push(surface);
					return surface;
				},
				provider: { viewSnapshot: async () => ({ snapshot: snapshotWithTotal(0), generatedAtMs: 0 }) },
				owner: () => OWNER,
			});
		makeController().show();
		makeController().show();
		assert.strictEqual(surfaces.length, 2);
		const match1 = /nonce="([A-Za-z0-9_-]{22})"/.exec(surfaces[0].html);
		const match2 = /nonce="([A-Za-z0-9_-]{22})"/.exec(surfaces[1].html);
		assert.ok(match1 !== null && match2 !== null);
		assert.notStrictEqual(match1[1], match2[1]);
	});
});
