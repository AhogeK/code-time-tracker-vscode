import * as path from 'path';

export interface WorkspaceFolderDescriptor {
	readonly key: string;
	readonly name: string;
}

const PROJECT_NAME_MAX_LENGTH = 255;

export interface ProjectResolution {
	readonly projectKey: string;
	readonly projectName: string;
}

/** Removes control characters and bounds the length of a user-controlled project name. */
export function sanitizeProjectName(name: string): string {
	const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
	return cleaned.length > PROJECT_NAME_MAX_LENGTH ? cleaned.slice(0, PROJECT_NAME_MAX_LENGTH) : cleaned;
}

/** Resolves the project attribution: workspace folder when present, else the file's parent directory. */
export function resolveProject(folder: WorkspaceFolderDescriptor | undefined, fsPath: string): ProjectResolution {
	if (folder) {
		return { projectKey: folder.key, projectName: sanitizeProjectName(folder.name) || 'Unknown' };
	}
	const directory = path.dirname(fsPath);
	const name = sanitizeProjectName(path.basename(directory));
	return { projectKey: directory, projectName: name.length > 0 ? name : 'Unknown' };
}
