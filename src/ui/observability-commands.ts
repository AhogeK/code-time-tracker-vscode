import {
	buildDiagnosticsReport,
	type DiagnosticsInput,
	type DiagnosticsSyncState,
} from '../common/diagnostics';
import type { AppErrorCode } from '../common/errors';
import { errorLogTag, type Logger } from '../common/logger';
import { describeSyncStatus, type SyncStatusInput, type SyncStatusSummary } from './sync-status-model';

export interface ObservabilitySyncStatusSource {
	readonly bound: boolean;
	readonly lastSyncAt?: string;
	readonly lastError?: { readonly code: AppErrorCode; readonly traceId?: string };
}

export interface DiagnosticsSyncStateSources {
	readonly syncEnabled: boolean;
	readonly serverConfigured: boolean;
	readonly status?: ObservabilitySyncStatusSource | undefined;
	readonly cursorResetPending: boolean;
	readonly pendingBinding: 'none' | 'valid' | 'invalid';
	readonly pendingReplay: boolean;
}

/** Maps a binding status snapshot onto the pure sync status model input, dropping all extra text. */
export function buildSyncStatusInput(
	syncEnabled: boolean,
	status: ObservabilitySyncStatusSource | undefined,
): SyncStatusInput {
	const lastSyncAt = status?.lastSyncAt;
	const lastError =
		status?.lastError === undefined
			? undefined
			: {
					code: status.lastError.code,
					...(status.lastError.traceId === undefined ? {} : { traceId: status.lastError.traceId }),
				};
	return {
		syncEnabled,
		bound: status?.bound ?? false,
		...(lastSyncAt === undefined ? {} : { lastSyncAt }),
		...(lastError === undefined ? {} : { lastError }),
	};
}

/** Builds the allowlisted diagnostics sync section from live settings, binding status and journals. */
export function buildDiagnosticsSyncState(sources: DiagnosticsSyncStateSources): DiagnosticsSyncState {
	const statusInput = buildSyncStatusInput(sources.syncEnabled, sources.status);
	return {
		enabled: sources.syncEnabled,
		bound: statusInput.bound,
		serverConfigured: sources.serverConfigured,
		...(statusInput.lastSyncAt === undefined ? {} : { lastSyncAt: statusInput.lastSyncAt }),
		...(statusInput.lastError === undefined ? {} : { lastError: statusInput.lastError }),
		cursorResetPending: sources.cursorResetPending,
		pendingBinding: sources.pendingBinding,
		pendingReplay: sources.pendingReplay,
		deviceState: describeSyncStatus(statusInput).deviceState,
	};
}

export interface ObservabilityCommandDeps {
	readonly collectDiagnostics: () => Promise<DiagnosticsInput>;
	readonly getSyncStatus: () => Promise<SyncStatusSummary | undefined>;
	readonly copy: (text: string) => Promise<void>;
	readonly showInfo: (message: string) => void;
	readonly showError: (message: string) => void;
	readonly logger?: Pick<Logger, 'warn'>;
}

export interface ObservabilityCommands {
	copyDiagnostics(): Promise<void>;
	showSyncStatus(): Promise<void>;
}

/** Pure command flows for the diagnostics report and sync status summary. */
export function createObservabilityCommands(deps: ObservabilityCommandDeps): ObservabilityCommands {
	return {
		async copyDiagnostics(): Promise<void> {
			try {
				const input = await deps.collectDiagnostics();
				const report = buildDiagnosticsReport(input);
				await deps.copy(report);
				deps.showInfo('Diagnostics copied.');
			} catch (error: unknown) {
				deps.logger?.warn('Copy diagnostics failed.', errorLogTag(error));
				deps.showError('The diagnostics could not be copied.');
			}
		},

		async showSyncStatus(): Promise<void> {
			try {
				const summary = await deps.getSyncStatus();
				if (summary === undefined) {
					deps.showInfo('Sync status: unavailable.');
					return;
				}
				deps.showInfo(summary.statusLine);
			} catch (error: unknown) {
				deps.logger?.warn('Sync status failed.', errorLogTag(error));
				deps.showError('Sync status is unavailable.');
			}
		},
	};
}
