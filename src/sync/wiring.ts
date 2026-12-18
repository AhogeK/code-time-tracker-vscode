import type { Logger } from '../common/logger';
import type { SyncRunResult } from './coordinator';
import type { SyncTriggerSource } from './scheduler';

export interface SyncAutomationScheduler {
	reschedule(): void;
	triggerNow(source: SyncTriggerSource): Promise<SyncRunResult>;
}

export interface SyncAutomationDeps {
	readonly scheduler: SyncAutomationScheduler;
	readonly getSettings: () => { readonly syncEnabled: boolean };
	readonly resolveProjectName: () => string | undefined;
	readonly onConfigurationChanged: (
		listener: (event: { affectsConfiguration(section: string): boolean }) => void,
	) => { dispose(): void };
	readonly onActiveEditorChanged: (listener: () => void) => { dispose(): void };
	readonly logger?: Pick<Logger, 'warn'>;
}

export interface SyncAutomation {
	readonly notifyBound: () => void;
	readonly dispose: () => void;
}

/** Wires settings, active-editor and bind events to scheduler triggers without depending on VS Code. */
export function createSyncAutomation(deps: SyncAutomationDeps): SyncAutomation {
	const trigger = (source: SyncTriggerSource): void => {
		try {
			void deps.scheduler.triggerNow(source).catch(() => {
				deps.logger?.warn('Sync trigger failed.', source);
			});
		} catch {
			deps.logger?.warn('Sync trigger failed.', source);
		}
	};

	let lastProjectName: string | undefined;

	const configurationSubscription = deps.onConfigurationChanged((event) => {
		if (!event.affectsConfiguration('codeTimeTracker.sync')) {
			return;
		}
		deps.scheduler.reschedule();
		if (deps.getSettings().syncEnabled) {
			trigger('settings');
		}
	});

	const editorSubscription = deps.onActiveEditorChanged(() => {
		const project = deps.resolveProjectName();
		if (project === undefined || project === lastProjectName) {
			return;
		}
		lastProjectName = project;
		trigger('project');
	});

	return {
		notifyBound(): void {
			deps.scheduler.reschedule();
			trigger('bind');
		},
		dispose(): void {
			configurationSubscription.dispose();
			editorSubscription.dispose();
		},
	};
}
