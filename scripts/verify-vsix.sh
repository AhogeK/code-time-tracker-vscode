#!/usr/bin/env bash
set -euo pipefail

# Deterministic VSIX content and privacy verifier for the release package.
# Usage: bash scripts/verify-vsix.sh [path/to/extension.vsix]

script_dir="$(cd "$(dirname "$0")" && pwd)"
repo_root="$(cd "${script_dir}/.." && pwd)"

version="$(sed -nE 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' "${repo_root}/package.json" | head -n 1)"
if [[ -z "${version}" ]]; then
	echo "verify-vsix failed: cannot read version from package.json" >&2
	exit 1
fi

if [[ $# -gt 1 ]]; then
	echo "usage: $0 [path/to/extension.vsix]" >&2
	exit 1
fi
if [[ $# -eq 1 ]]; then
	vsix="$1"
else
	vsix="${repo_root}/code-time-tracker-vscode-${version}.vsix"
fi

if [[ ! -f "${vsix}" ]]; then
	echo "verify-vsix failed: VSIX not found: ${vsix}" >&2
	exit 1
fi

base_name="$(basename "${vsix}")"
name_regex='^code-time-tracker-vscode-(.+)\.vsix$'
if [[ ! "${base_name}" =~ ${name_regex} ]]; then
	echo "verify-vsix failed: VSIX path must end in code-time-tracker-vscode-<version>.vsix (got '${base_name}'); usage: $0 [path/to/code-time-tracker-vscode-<version>.vsix]" >&2
	exit 1
fi
file_version="${BASH_REMATCH[1]}"
if [[ "${file_version}" != "${version}" ]]; then
	echo "verify-vsix failed: VSIX filename version '${file_version}' does not match package.json version '${version}'" >&2
	exit 1
fi

tmp="$(mktemp -d)"
chmod 700 "${tmp}"
trap 'rm -rf -- "$tmp"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

listing="${tmp}/listing"
unzip -Z1 "${vsix}" > "${listing}"

fail() {
	echo "verify-vsix failed: $1" >&2
	shift
	if [[ $# -gt 0 ]]; then
		printf '%s\n' "$@" >&2
	fi
	exit 1
}

entry_ok() {
	case "$1" in
		extension.vsixmanifest) return 0 ;;
		'[Content_Types].xml') return 0 ;;
		extension/package.json) return 0 ;;
		extension/readme.md) return 0 ;;
		extension/changelog.md) return 0 ;;
	extension/LICENSE.txt) return 0 ;;
	extension/THIRD-PARTY-NOTICES.txt) return 0 ;;
	extension/images/*) return 0 ;;
	extension/dist/*) return 0 ;;
		*) return 1 ;;
	esac
}

entry_count=0
bad_entries=()
while IFS= read -r entry; do
	[[ -z "${entry}" ]] && continue
	entry_count=$((entry_count + 1))
	if [[ "${entry}" == /* || "${entry}" == *..* || "${entry}" == *\\* ]] || ! entry_ok "${entry}"; then
		bad_entries+=("${entry}")
	fi
done < "${listing}"

if [[ ${#bad_entries[@]} -gt 0 ]]; then
	fail "VSIX contains entries outside the allowlist:" "${bad_entries[@]}"
fi

has_entry() {
	grep -Fxq -- "$1" "${listing}"
}

required=(
	extension.vsixmanifest
	'[Content_Types].xml'
	extension/package.json
	extension/readme.md
	extension/changelog.md
	extension/LICENSE.txt
	extension/THIRD-PARTY-NOTICES.txt
	extension/images/icon.png
	extension/dist/extension.js
	extension/dist/storage-worker.js
	extension/dist/data-transfer-worker.js
	extension/dist/webview/main.js
	extension/dist/webview/main.css
	extension/dist/webview/settings.js
	extension/dist/webview/settings.css
)
missing=()
for entry in "${required[@]}"; do
	if ! has_entry "${entry}"; then
		missing+=("${entry}")
	fi
done
if [[ ${#missing[@]} -gt 0 ]]; then
	fail "VSIX is missing required entries:" "${missing[@]}"
fi

extract_dir="${tmp}/zip"
unzip -q "${vsix}" -d "${extract_dir}"

if ! grep -qF 'Apache ECharts' "${extract_dir}/extension/THIRD-PARTY-NOTICES.txt"; then
	fail 'THIRD-PARTY-NOTICES.txt must carry the bundled Apache ECharts notice'
fi

if ! grep -qF 'Mike Bostock' "${extract_dir}/extension/THIRD-PARTY-NOTICES.txt"; then
	fail 'THIRD-PARTY-NOTICES.txt must carry the d3 license bundled by Apache ECharts'
fi

if ! grep -qF 'ABAP CDS' "${extract_dir}/extension/dist/storage-worker.js"; then
	fail "extension/dist/storage-worker.js does not contain the bundled language vocabulary token"
fi

node - "${extract_dir}/extension/package.json" "${file_version}" <<'NODE'
const fs = require('node:fs');
const pkgPath = process.argv[2];
const expectedVersion = process.argv[3];
const failures = [];
const check = (ok, message) => {
	if (!ok) failures.push(message);
};
let pkg;
try {
	pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
} catch (error) {
	console.error(`verify-vsix failed: cannot parse extension/package.json: ${error.message}`);
	process.exit(1);
}
check(pkg.version === expectedVersion, `version must equal VSIX filename version (${expectedVersion})`);
check(pkg.main === './dist/extension.js', 'main must be ./dist/extension.js');
check(pkg.publisher === 'AhogeK', 'publisher must be AhogeK');
check(pkg.license === 'MIT', 'license must be MIT');
check(pkg.icon === 'images/icon.png', 'icon must be images/icon.png');
check(pkg.engines && pkg.engines.vscode === '^1.137.0', 'engines.vscode must be ^1.137.0');
check(
	Boolean(pkg.repository) &&
		pkg.repository.type === 'git' &&
		pkg.repository.url === 'https://github.com/AhogeK/code-time-tracker-vscode.git',
	'repository.url must be the exact public git URL (no userinfo)',
);
const runtimeDeps = pkg.dependencies ? Object.keys(pkg.dependencies) : [];
check(
	runtimeDeps.every((name) => name === 'echarts'),
	'runtime dependencies must be absent or bundle-only (echarts, inlined into dist/webview)',
);
const props = pkg.contributes && pkg.contributes.configuration && pkg.contributes.configuration.properties;
check(
	Boolean(props) &&
		Boolean(props['codeTimeTracker.sync.serverUrl']) &&
		props['codeTimeTracker.sync.serverUrl'].default === 'https://ctt.ahogek.com/ctt-server',
	'codeTimeTracker.sync.serverUrl default must be "https://ctt.ahogek.com/ctt-server"',
);
if (failures.length > 0) {
	console.error('verify-vsix failed: package.json contract violations:');
	for (const failure of failures) console.error(`- ${failure}`);
	process.exit(1);
}
NODE

node - "${extract_dir}/extension/images/icon.png" <<'NODE'
const fs = require('node:fs');
const iconPath = process.argv[2];
const icon = fs.readFileSync(iconPath);
const signature = icon.subarray(0, 8).toString('hex');
if (signature !== '89504e470d0a1a0a') {
	console.error('verify-vsix failed: images/icon.png is not a PNG file');
	process.exit(1);
}
const width = icon.readUInt32BE(16);
const height = icon.readUInt32BE(20);
if (width !== 128 || height !== 128) {
	console.error(`verify-vsix failed: images/icon.png must be 128x128 (got ${width}x${height})`);
	process.exit(1);
}
NODE

at='@'
email_pattern="[A-Za-z0-9._%+-]+${at}[A-Za-z0-9.-]+[.][A-Za-z]{2,}"
privacy_patterns=(
	'/Users/[A-Za-z0-9._-]+'
	'/home/[A-Za-z0-9._-]+'
	'C:\\+Users'
	'cttak_[A-Za-z0-9_-]{10,}'
	'gho_[A-Za-z0-9]{10,}'
	'ghp_[A-Za-z0-9]{10,}'
	'github_pat_[A-Za-z0-9_]{10,}'
	'eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}'
	'-100[0-9]{9,}'
	'Bearer [A-Za-z0-9._~+/=-]{12,}'
	"${email_pattern}"
	'BEGIN ([A-Z0-9 ]+ )?PRIVATE KEY'
)
ip_pattern='\b([0-9]{1,3}\.){3}[0-9]{1,3}\b'

for pattern in "${privacy_patterns[@]}"; do
	hits="$(cd "${extract_dir}" && grep -rlE -e "${pattern}" . 2>/dev/null || true)"
	if [[ -n "${hits}" ]]; then
		entries="$(printf '%s\n' "${hits}" | sed -e 's|^\./||' | sort -u)"
		fail "privacy pattern matched VSIX entries (filenames only):" ${entries}
	fi
done

ip_hits="$(cd "${extract_dir}" && grep -roE -e "${ip_pattern}" . 2>/dev/null || true)"
if [[ -n "${ip_hits}" ]]; then
	bad_ip_entries="$(printf '%s\n' "${ip_hits}" |
		awk -F: '{ ip = $NF; if (ip !~ /^(127\.0\.0\.1|0\.0\.0\.0|192\.0\.2\.[0-9]{1,3})$/) print $1 }' |
		sed -e 's|^\./||' | sort -u)"
	if [[ -n "${bad_ip_entries}" ]]; then
		fail "non-allowlisted IPv4 pattern matched VSIX entries (filenames only):" ${bad_ip_entries}
	fi
fi

dist_bytes="$(find "${extract_dir}/extension/dist" -type f -exec cat {} + | wc -c | tr -d '[:space:]')"
dist_size="$(du -sh "${extract_dir}/extension/dist" | awk '{print $1}')"
sha256="$(shasum -a 256 "${vsix}" | awk '{print $1}')"

echo "VSIX verified: ${vsix}"
echo "Entries: ${entry_count}"
echo "Dist size: ${dist_size} (${dist_bytes} bytes)"
echo "SHA-256: ${sha256}"
