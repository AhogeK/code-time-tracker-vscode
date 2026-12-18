import { AppError, type AppErrorCode } from '../common/errors';

/**
 * Fixed, vetted data-transfer failure.
 *
 * Messages are built only from static text and bounded row/count numbers. Never attach raw
 * filesystem, parser or storage errors as `cause`; those can contain paths or file content.
 */
export class DataTransferError extends AppError {
	readonly imported: number;

	constructor(code: AppErrorCode, message: string, imported = 0) {
		super({ code, message });
		this.imported = imported;
	}
}
