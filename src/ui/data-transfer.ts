import { AppError } from '../common/errors';
import type { Logger } from '../common/logger';
import { DataTransferError } from '../import-export/errors';
import {
	buildInclusiveDateRange,
	type ExportRange,
} from '../import-export/format';
import type { DataTransferService } from '../import-export/service';
import { projectPublicFailure, type PublicFailure } from './public-errors';

export const INVALID_DATE_RANGE_MESSAGE =
	'Choose a valid start and end date (YYYY-MM-DD); the start must be on or before the end.';
export const DATA_TRANSFER_BUSY_MESSAGE = 'A data transfer is already in progress.';

export type ExportScopeChoice = 'all' | 'range';

export interface DataTransferFlowDeps {
	readonly service: Pick<DataTransferService, 'exportToFile' | 'importFromFile'>;
	readonly pickScope: () => Promise<ExportScopeChoice | undefined>;
	readonly inputDate: (prompt: string, placeHolder: string, value?: string) => Promise<string | undefined>;
	readonly showSaveDialog: (defaultFileName: string) => Promise<string | undefined>;
	readonly showOpenDialog: () => Promise<string | undefined>;
	readonly withProgress: <T>(title: string, task: () => Promise<T>) => Promise<T>;
	readonly showInfo: (message: string) => void;
	readonly showError: (message: string) => void;
	readonly refresh: () => Promise<PublicFailure | undefined>;
	readonly logger?: Pick<Logger, 'warn'>;
}

export interface DataTransferFlows {
	exportData(): Promise<void>;
	importData(): Promise<void>;
}

/** Class-first public projection: DataTransferError always carries a vetted message. */
export function publicDataTransferMessage(error: unknown): string {
	if (error instanceof DataTransferError) {
		return error.message;
	}
	return projectPublicFailure(error).message;
}

function safeFlowError(error: unknown): AppError {
	if (error instanceof DataTransferError) {
		return error;
	}
	if (error instanceof AppError) {
		return new AppError({ code: error.code, message: 'Data transfer failed.' });
	}
	return new AppError({ code: 'UNKNOWN', message: 'Data transfer failed.' });
}

async function refreshSurfaces(deps: DataTransferFlowDeps): Promise<void> {
	try {
		const failure = await deps.refresh();
		if (failure !== undefined) {
			deps.showError(failure.message);
		}
	} catch {
		deps.showError('The statistics view could not be refreshed.');
	}
}

async function runExport(deps: DataTransferFlowDeps): Promise<void> {
	try {
		const scope = await deps.pickScope();
		if (scope === undefined) {
			return;
		}
		let range: ExportRange | undefined;
		let defaultFileName = 'code-time-export-all.json';
		if (scope === 'range') {
			const startDate = await deps.inputDate('Start date (YYYY-MM-DD)', 'YYYY-MM-DD');
			if (startDate === undefined) {
				return;
			}
			const endDate = await deps.inputDate('End date (YYYY-MM-DD, inclusive)', 'YYYY-MM-DD', startDate);
			if (endDate === undefined) {
				return;
			}
			const trimmedStart = startDate.trim();
			const trimmedEnd = endDate.trim();
			const built = buildInclusiveDateRange(trimmedStart, trimmedEnd);
			if (built === null) {
				deps.showError(INVALID_DATE_RANGE_MESSAGE);
				return;
			}
			range = built;
			defaultFileName = `code-time-export-${trimmedStart}-to-${trimmedEnd}.json`;
		}
		const targetPath = await deps.showSaveDialog(defaultFileName);
		if (targetPath === undefined) {
			return;
		}
		const result = await deps.withProgress('Exporting Code Time Tracker data…', () =>
			deps.service.exportToFile(targetPath, range),
		);
		deps.showInfo(`Exported ${result.exported} session(s).`);
	} catch (error: unknown) {
		deps.logger?.warn('Export data failed.', safeFlowError(error));
		deps.showError(publicDataTransferMessage(error));
	}
}

async function runImport(deps: DataTransferFlowDeps): Promise<void> {
	try {
		const sourcePath = await deps.showOpenDialog();
		if (sourcePath === undefined) {
			return;
		}
		const result = await deps.withProgress('Importing Code Time Tracker data…', () =>
			deps.service.importFromFile(sourcePath),
		);
		deps.showInfo(
			`Imported ${result.imported} session(s), skipped ${result.skipped} duplicate(s), failed ${result.failed}.`,
		);
		await refreshSurfaces(deps);
	} catch (error: unknown) {
		deps.logger?.warn('Import data failed.', safeFlowError(error));
		if (error instanceof DataTransferError && error.imported > 0) {
			await refreshSurfaces(deps);
		}
		deps.showError(publicDataTransferMessage(error));
	}
}

export function createDataTransferFlows(deps: DataTransferFlowDeps): DataTransferFlows {
	let busy = false;
	const runExclusive = async (task: () => Promise<void>): Promise<void> => {
		if (busy) {
			deps.showError(DATA_TRANSFER_BUSY_MESSAGE);
			return;
		}
		busy = true;
		try {
			await task();
		} finally {
			busy = false;
		}
	};
	return {
		exportData: () => runExclusive(() => runExport(deps)),
		importData: () => runExclusive(() => runImport(deps)),
	};
}
