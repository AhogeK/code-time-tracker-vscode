#!/usr/bin/env bash
set -euo pipefail

# Local gate: worktree guard, compile (tsc + eslint + esbuild), privacy scan over
# repository files, changed lines, commit messages and PR text (when gh is available).
# Pass --test to also run the real host tests.
cd "$(dirname "$0")/.."

bash scripts/check-worktree.sh
pnpm run compile

if [[ -n "$(git ls-files .plans)" ]]; then
	echo "Privacy gate failed: .plans/ is tracked; AI work products belong under gitignored .omp/." >&2
	exit 1
fi

# Branches that do not descend from develop deliver to master; they must not track AI files.
# (check-worktree.sh keeps the primary worktree on develop and rejects master, so the old
# branch-name check for master was unreachable.)
if [[ "$(git branch --show-current)" != "develop" ]] &&
	! git merge-base --is-ancestor origin/develop HEAD 2>/dev/null &&
	git ls-files | grep -qE '^(AGENTS\.md|SKILL_GRAPH\.md|memory-bank/|\.agents/|\.omp/)'; then
	echo "Privacy gate failed: AI files must not be tracked on master delivery branches." >&2
	exit 1
fi

fail() {
	echo "Privacy gate failed: $1" >&2
	if [[ -n "${2:-}" ]]; then
		echo "$2" >&2
	fi
	exit 1
}

# Echo file:line locations only; never echo matched content (it may be the secret itself).
locations_only() {
	printf '%s\n' "$1" | sed -E 's/^([^:]+:[0-9]+):.*/\1/' | head -20
}

line_numbers_only() {
	printf '%s\n' "$1" | sed -E 's/^([0-9]+):.*/line \1/' | head -20
}

# Version gate: the version shown to readers must match package.json, and the host
# requirement must never be presented as the product version.
package_version="$(node -p "require('./package.json').version")"
for target in "assets/readme/hero.svg" "README.md"; do
	if ! grep -qF "v${package_version}" "${target}"; then
		echo "Version gate failed: ${target} does not show v${package_version}." >&2
		exit 1
	fi
done
if ! grep -qF "[${package_version}]" CHANGELOG.md; then
	echo "Version gate failed: CHANGELOG.md has no [${package_version}] entry." >&2
	exit 1
fi

file_patterns=(
	'/Users/[A-Za-z0-9._-]+'
	'/home/[A-Za-z0-9._-]+'
	'C:\\Users\\[A-Za-z0-9._-]+'
	'cttak_[A-Za-z0-9_-]{10,}'
	'gho_[A-Za-z0-9]{10,}'
	'ghp_[A-Za-z0-9]{10,}'
	'github_pat_[A-Za-z0-9_]{10,}'
	'eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}'
	'-100[0-9]{9,}'
	'Bearer [A-Za-z0-9._~+/=-]{12,}'
)

email_pattern='[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}'
ip_pattern='\b([0-9]{1,3}\.){3}[0-9]{1,3}\b'
ip_allow='^(127\.0\.0\.1|0\.0\.0\.0|192\.0\.2\.[0-9]{1,3})$'

check_repository_files() {
	local pattern label
	for pattern in "${file_patterns[@]}"; do
		if hits="$(git ls-files -z -co --exclude-standard | xargs -0 grep -nEI -e "${pattern}" -- 2>/dev/null)"; then
			fail "pattern '${pattern}' matched repository files" "$(locations_only "${hits}")"
		fi
	done

	local ip_hits locations=""
	ip_hits="$(git ls-files -z -co --exclude-standard | xargs -0 grep -noEI -e "${ip_pattern}" -- 2>/dev/null || true)"
	if [[ -n "${ip_hits}" ]]; then
		while IFS= read -r row; do
			local ip="${row##*:}"
			if ! printf '%s\n' "${ip}" | grep -qE "${ip_allow}"; then
				locations="${locations}${row%:*}"$'\n'
			fi
		done <<< "${ip_hits}"
		if [[ -n "${locations}" ]]; then
			fail "host IPv4 pattern matched repository files" "$(printf '%s' "${locations}" | head -20)"
		fi
	fi
}

check_text() {
	local label="$1"
	local text="$2"
	if [[ -z "${text}" ]]; then
		return 0
	fi
	if hits="$(printf '%s\n' "${text}" | grep -nEI -e "${email_pattern}")"; then
		fail "email pattern matched ${label}" "$(line_numbers_only "${hits}")"
	fi
	local pattern
	for pattern in "${file_patterns[@]}"; do
		if hits="$(printf '%s\n' "${text}" | grep -nEI -e "${pattern}")"; then
			fail "pattern '${pattern}' matched ${label}" "$(line_numbers_only "${hits}")"
		fi
	done
	local ip_matches
	ip_matches="$(printf '%s\n' "${text}" | grep -oEI -e "${ip_pattern}" || true)"
	if [[ -n "${ip_matches}" ]] && printf '%s\n' "${ip_matches}" | grep -qEv "${ip_allow}"; then
		fail "host IPv4 pattern matched ${label}"
	fi
}

check_repository_files

base=""
if git rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' >/dev/null 2>&1; then
	base="@{upstream}"
elif git rev-parse --verify origin/develop >/dev/null 2>&1; then
	base="origin/develop"
fi

changed_text=""
if [[ -n "${base}" ]]; then
	changed_text="$(git diff --unified=0 "${base}...HEAD" -- . 2>/dev/null | grep '^+' | grep -v '^+++' || true)"
fi
changed_text="${changed_text}"$'\n'"$(git diff --unified=0 HEAD -- . 2>/dev/null | grep '^+' | grep -v '^+++' || true)"
check_text "changed lines" "${changed_text}"

new_files="$(git ls-files -o --exclude-standard -z | xargs -0 grep -nHI -E -e '.' -- 2>/dev/null || true)"
if [[ -n "${new_files}" ]]; then
	if hits="$(printf '%s\n' "${new_files}" | grep -EI -e "${email_pattern}")"; then
		fail "email pattern matched new files" "$(locations_only "${hits}")"
	fi
	for pattern in "${file_patterns[@]}"; do
		if hits="$(printf '%s\n' "${new_files}" | grep -EI -e "${pattern}")"; then
			fail "pattern '${pattern}' matched new files" "$(locations_only "${hits}")"
		fi
	done
	ip_matches="$(printf '%s\n' "${new_files}" | grep -oEI -e "${ip_pattern}" || true)"
	if [[ -n "${ip_matches}" ]] && printf '%s\n' "${ip_matches}" | grep -qEv "${ip_allow}"; then
		fail "host IPv4 pattern matched new files"
	fi
fi

commit_text=""
if [[ -n "${base}" ]]; then
	commit_text="$(git log --format='%H%n%B' "${base}..HEAD" 2>/dev/null || true)"
fi
check_text "commit messages" "${commit_text}"

if command -v gh >/dev/null 2>&1; then
	if pr_text="$(gh pr view --json title,body -q '.title + "\n" + .body' 2>/dev/null)"; then
		check_text "PR title/body" "${pr_text}"
	fi
fi

echo "Privacy scan passed (repository files, changed lines, new files, commit messages, PR text when available)."

if [[ "${1:-}" == "--test" ]]; then
	# macOS Unix sockets cap path length (~104 chars); a deep linked worktree
	# exceeds it, so run the host tests from the primary worktree with a config path.
	main_worktree="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
	current_dir="$(pwd -P)"
	if [[ -n "${main_worktree}" && "${current_dir}" != "${main_worktree}" && "${current_dir}" == "${main_worktree}/"* ]]; then
		relative_worktree="${current_dir#"${main_worktree}/"}"
		(cd "${main_worktree}" && ./node_modules/.bin/vscode-test --config "${relative_worktree}/.vscode-test.mjs")
	else
		pnpm run test
	fi
fi
