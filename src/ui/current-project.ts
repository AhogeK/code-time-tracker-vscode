import * as vscode from 'vscode';
import { resolveProject } from '../tracking/project';

export interface ActiveDocumentDescriptor {
	readonly scheme: string;
	readonly isUntitled: boolean;
	readonly fsPath: string;
}

export interface WorkspaceFolderDescriptor {
	readonly key: string;
	readonly name: string;
}

/**
 * Pure project-name resolution for a document: only files (not untitled/remote/virtual) count.
 * Name-only semantics mirror the plugin and status bar project filter.
 */
export function projectNameForDocument(
	document: ActiveDocumentDescriptor,
	folder: WorkspaceFolderDescriptor | undefined,
): string | undefined {
	if (document.scheme !== 'file' || document.isUntitled) {
		return undefined;
	}
	return resolveProject(folder, document.fsPath).projectName;
}

/** Resolves a given editor's project name, or undefined when no file project is active. */
export function resolveProjectNameForEditor(editor: vscode.TextEditor | undefined): string | undefined {
	if (editor === undefined) {
		return undefined;
	}
	const document = editor.document;
	const folder = vscode.workspace.getWorkspaceFolder(document.uri);
	const descriptor =
		folder === undefined ? undefined : { key: folder.uri.toString(), name: folder.name };
	return projectNameForDocument(
		{ scheme: document.uri.scheme, isUntitled: document.isUntitled, fsPath: document.uri.fsPath },
		descriptor,
	);
}

/** Resolves the active editor's project name, or undefined when no file project is active. */
export function resolveCurrentProjectName(): string | undefined {
	return resolveProjectNameForEditor(vscode.window.activeTextEditor);
}
