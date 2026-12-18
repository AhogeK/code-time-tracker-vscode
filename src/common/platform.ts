/** Maps Node's platform key to the user-facing name used in shared rows and device metadata. */
export function mapPlatform(platform: NodeJS.Platform): string {
	if (platform === 'darwin') {
		return 'macOS';
	}
	if (platform === 'win32') {
		return 'Windows';
	}
	if (platform === 'linux') {
		return 'Linux';
	}
	return platform;
}
