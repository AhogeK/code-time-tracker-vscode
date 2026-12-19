import { randomBytes } from 'crypto';
import * as vscode from 'vscode';
import type { OwnerScope } from '../storage/models';
import {
	parseWebviewMessage,
	type ExtensionToWebviewMessage,
	type WebviewRequestMessage,
} from '../webview/protocol';
import { projectPublicFailure } from './public-errors';
import { buildStatisticsHtml } from './statistics-html';
import type { StatsProvider } from './stats-provider';

export const STATISTICS_PANEL_TITLE = 'Code Time Tracker Statistics';
export const STATISTICS_PANEL_VIEW_TYPE = 'codeTimeTracker.statistics';

interface DisposableLike {
	dispose(): void;
}

/** Host-independent surface used by the panel controller (adapter over `vscode.WebviewPanel`). */
export interface PanelSurface {
	readonly cspSource: string;
	readonly scriptUri: string;
	readonly styleUri: string;
	setHtml(html: string): void;
	postMessage(message: ExtensionToWebviewMessage): void;
	onDidReceiveMessage(listener: (raw: unknown) => void): DisposableLike;
	onDidDispose(listener: () => void): DisposableLike;
	reveal(): void;
	dispose(): void;
}

/** Adapts a real VS Code webview panel to `PanelSurface`. */
export function createVscodePanelSurface(
	panel: vscode.WebviewPanel,
	scriptResource: vscode.Uri,
	styleResource: vscode.Uri,
): PanelSurface {
	return {
		cspSource: panel.webview.cspSource,
		scriptUri: panel.webview.asWebviewUri(scriptResource).toString(),
		styleUri: panel.webview.asWebviewUri(styleResource).toString(),
		setHtml: (html) => {
			panel.webview.html = html;
		},
		postMessage: (message) => {
			void Promise.resolve(panel.webview.postMessage(message)).catch(() => undefined);
		},
		onDidReceiveMessage: (listener) => panel.webview.onDidReceiveMessage(listener),
		onDidDispose: (listener) => panel.onDidDispose(listener),
		reveal: () => panel.reveal(),
		dispose: () => {
			panel.dispose();
		},
	};
}

export interface StatisticsPanelControllerOptions {
	readonly createSurface: () => PanelSurface;
	readonly provider: Pick<StatsProvider, 'viewSnapshot'>;
	readonly owner: () => OwnerScope;
	readonly onDebug?: (message: string) => void;
	readonly nonceFactory?: () => string;
}

/**
 * Owns the singleton statistics webview panel: nonce/CSP document, typed message handshake,
 * single-flight snapshot transport with at most one queued rerun, stale-result dropping, and
 * idempotent cleanup on user close or controller disposal.
 */
export class StatisticsPanelController {
	private surface: PanelSurface | undefined;
	private messageSubscription: DisposableLike | undefined;
	private disposeSubscription: DisposableLike | undefined;
	private generation = 0;
	private loadToken = 0;
	private inFlight = false;
	private pendingRerun = false;
	private disposed = false;
	private projectFilter: string | null = null;
	private readonly nonceFactory: () => string;

	constructor(private readonly options: StatisticsPanelControllerOptions) {
		this.nonceFactory = options.nonceFactory ?? (() => randomBytes(16).toString('base64url'));
	}

	/** Opens the panel, or reveals and reloads the existing one. */
	show(): void {
		if (this.disposed) {
			return;
		}
		if (this.surface !== undefined) {
			this.surface.reveal();
			this.requestLoad();
			return;
		}
		const surface = this.options.createSurface();
		this.surface = surface;
		this.messageSubscription = surface.onDidReceiveMessage((raw) => this.handleMessage(surface, raw));
		this.disposeSubscription = surface.onDidDispose(() => this.handleSurfaceDisposed(surface));
		const nonce = this.nonceFactory();
		const html = buildStatisticsHtml({
			cspSource: surface.cspSource,
			nonce,
			scriptUri: surface.scriptUri,
			styleUri: surface.styleUri,
		});
		surface.setHtml(html);
	}

	/** Requests a reload of the open panel; a no-op when no panel is open. */
	refresh(): void {
		if (this.surface !== undefined) {
			this.requestLoad();
		}
	}

	/** Releases the panel and ignores any late async results. Idempotent. */
	dispose(): void {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		this.generation += 1;
		this.loadToken += 1;
		this.inFlight = false;
		this.pendingRerun = false;
		this.projectFilter = null;
		const surface = this.surface;
		this.surface = undefined;
		this.messageSubscription?.dispose();
		this.messageSubscription = undefined;
		this.disposeSubscription?.dispose();
		this.disposeSubscription = undefined;
		surface?.dispose();
	}

	private handleMessage(surface: PanelSurface, raw: unknown): void {
		if (this.disposed || this.surface !== surface) {
			return;
		}
		const message: WebviewRequestMessage | null = parseWebviewMessage(raw);
		if (message === null) {
			this.options.onDebug?.('Ignored an invalid statistics webview message.');
			return;
		}
		if (message.type === 'filter') {
			this.projectFilter = message.projectName;
		}
		this.requestLoad();
	}

	private handleSurfaceDisposed(surface: PanelSurface): void {
		if (this.surface !== surface) {
			return;
		}
		this.generation += 1;
		this.loadToken += 1;
		this.inFlight = false;
		this.pendingRerun = false;
		this.projectFilter = null;
		this.surface = undefined;
		this.messageSubscription?.dispose();
		this.messageSubscription = undefined;
		this.disposeSubscription?.dispose();
		this.disposeSubscription = undefined;
	}

	private requestLoad(): void {
		const surface = this.surface;
		if (this.disposed || surface === undefined) {
			return;
		}
		this.generation += 1;
		surface.postMessage({ type: 'loading' });
		if (this.inFlight) {
			this.pendingRerun = true;
			return;
		}
		void this.startLoad(surface);
	}

	private async startLoad(surface: PanelSurface): Promise<void> {
		this.loadToken += 1;
		const token = this.loadToken;
		const generation = this.generation;
		const projectFilter = this.projectFilter;
		this.inFlight = true;
		let message: ExtensionToWebviewMessage;
		try {
			const result = await this.options.provider.viewSnapshot(
				this.options.owner(),
				projectFilter ?? undefined,
			);
			message = {
				type: 'snapshot',
				snapshot: result.snapshot,
				generatedAtMs: result.generatedAtMs,
				projectName: projectFilter,
			};
		} catch (error: unknown) {
			const failure = projectPublicFailure(error);
			message = { type: 'error', code: failure.code, message: failure.message };
		}
		if (this.disposed || token !== this.loadToken) {
			return;
		}
		this.inFlight = false;
		if (this.surface !== surface) {
			return;
		}
		if (generation === this.generation) {
			surface.postMessage(message);
		}
		if (this.pendingRerun) {
			this.pendingRerun = false;
			if (this.generation !== generation) {
				void this.startLoad(surface);
			}
		}
	}
}
