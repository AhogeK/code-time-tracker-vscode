import { AppError } from '../common/errors';
import type { Logger } from '../common/logger';
import type { SyncBindingService } from '../sync/binding';
import type { SyncRunResult } from '../sync/coordinator';
import { projectPublicFailure } from './public-errors';

export interface SyncCommandFlowsDeps {
	readonly getBinding: () => Pick<SyncBindingService, 'bindApiKey' | 'testConnection' | 'unbindApiKey'> | undefined;
	readonly inputApiKey: () => Promise<string | undefined>;
	readonly confirmUnbind: () => Promise<boolean>;
	readonly showInfo: (message: string) => void;
	readonly showError: (message: string) => void;
	readonly refresh?: () => Promise<void>;
	readonly runSyncNow: () => Promise<SyncRunResult>;
	readonly unavailableMessage: string;
	readonly logger?: Pick<Logger, 'warn'>;
}

export interface SyncCommandFlows {
	bindApiKey(): Promise<void>;
	testConnection(): Promise<void>;
	unbindApiKey(): Promise<void>;
	syncNow(): Promise<void>;
}

function failureCode(error: unknown): string {
	return projectPublicFailure(error).code;
}

export function createSyncCommandFlows(deps: SyncCommandFlowsDeps): SyncCommandFlows {
	const refresh = async (): Promise<void> => {
		if (deps.refresh === undefined) {
			return;
		}
		try {
			await deps.refresh();
		} catch {
			deps.showError('The statistics view could not be refreshed.');
		}
	};

	const requireBinding = (): Pick<SyncBindingService, 'bindApiKey' | 'testConnection' | 'unbindApiKey'> | undefined => {
		const binding = deps.getBinding();
		if (binding === undefined) {
			deps.showError(deps.unavailableMessage);
			return undefined;
		}
		return binding;
	};

	return {
		async bindApiKey(): Promise<void> {
			const binding = requireBinding();
			if (binding === undefined) {
				return;
			}
			const rawKey = await deps.inputApiKey();
			if (rawKey === undefined) {
				return;
			}
			try {
				const result = await binding.bindApiKey(rawKey);
				deps.showInfo(`Sync API key bound (${result.apiKeyPrefix}…).`);
				await refresh();
			} catch (error: unknown) {
				deps.logger?.warn('Bind API key failed.', failureCode(error));
				deps.showError(projectPublicFailure(error).message);
			}
		},

		async testConnection(): Promise<void> {
			const binding = requireBinding();
			if (binding === undefined) {
				return;
			}
			try {
				await binding.testConnection();
				deps.showInfo('Connected to ctt-server.');
			} catch (error: unknown) {
				deps.logger?.warn('Test sync connection failed.', failureCode(error));
				deps.showError(projectPublicFailure(error).message);
			}
		},

		async syncNow(): Promise<void> {
			try {
				const result = await deps.runSyncNow();
				if (result.outcome === 'completed') {
					deps.showInfo('Sync completed.');
					return;
				}
				if (result.outcome === 'failed') {
					deps.logger?.warn('Sync failed.', failureCode(result.error));
					deps.showError(projectPublicFailure(result.error).message);
					return;
				}
				switch (result.reason) {
					case 'busy':
						deps.showInfo('A sync is already in progress.');
						break;
					case 'unbound':
						deps.showError(
							projectPublicFailure(
								new AppError({ code: 'SYNC_NOT_CONFIGURED', message: 'Cloud sync is not configured.' }),
							).message,
						);
						break;
					case 'disabled':
					case 'disposed':
						deps.showInfo('Cloud sync is disabled.');
						break;
				}
			} catch (error: unknown) {
				deps.logger?.warn('Sync failed.', failureCode(error));
				deps.showError(projectPublicFailure(error).message);
			}
		},

		async unbindApiKey(): Promise<void> {
			const binding = requireBinding();
			if (binding === undefined) {
				return;
			}
			if (!(await deps.confirmUnbind())) {
				return;
			}
			try {
				await binding.unbindApiKey();
				deps.showInfo('API key removed.');
				await refresh();
			} catch (error: unknown) {
				deps.logger?.warn('Unbind API key failed.', failureCode(error));
				deps.showError(
					error instanceof AppError ? projectPublicFailure(error).message : 'The sync API key could not be removed.',
				);
			}
		},
	};
}
