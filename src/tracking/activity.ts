export interface MinimalContentChange {
	readonly text: string;
	readonly rangeLength: number;
}

/** Empty or metadata-only change events do not count as coding activity. */
export function isMeaningfulChange(changes: readonly MinimalContentChange[]): boolean {
	return changes.some((change) => change.text.length > 0 || change.rangeLength > 0);
}

export interface DocumentDescriptor {
	readonly scheme: string;
	readonly isUntitled: boolean;
	readonly isClosed: boolean;
	readonly languageId: string;
}

export type DocumentClassification = 'trackable' | 'untitled' | 'non-local' | 'closed' | 'read-only';

/** Filters out documents that must never produce coding activity. */
export function classifyDocument(document: DocumentDescriptor, writable: boolean): DocumentClassification {
	if (document.isUntitled || document.scheme === 'untitled') {
		return 'untitled';
	}
	if (document.scheme !== 'file') {
		return 'non-local';
	}
	if (document.isClosed) {
		return 'closed';
	}
	if (!writable) {
		return 'read-only';
	}
	return 'trackable';
}
