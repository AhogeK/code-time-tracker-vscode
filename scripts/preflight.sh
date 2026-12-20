#!/usr/bin/env bash
set -euo pipefail

# Local gate: worktree guard, compile (tsc + eslint + esbuild), privacy scan over
# repository files, changed lines, commit messages and PR text (when gh is available).
# Pass --test to also run the real host tests.
cd "$(dirname "$0")/.."

bash scripts/check-worktree.sh

# Version gate: the version shown to readers must match package.json exactly, the
# rendered hero must match its source, and a host version must never sit in the hero
# badge row where it reads as the product version.
version_token_pattern='v?[0-9]+\.[0-9]+\.[0-9]+'
gate_failures=()

fail_gate() {
	gate_failures+=("$1")
	echo "Version gate failed: $1" >&2
	if [[ -n "${2:-}" ]]; then
		echo "$2" >&2
	fi
}

check_version_gate() {
	local package_version status_paragraph hero_text token changelog_entry lock_svg lock_png
	package_version="$(node -p "require('./package.json').version")"

	status_paragraph="$(awk '/^\*\*Status:\*\*/{f=1} f&&/^[[:space:]]*$/{exit} f&&/^</{exit} f{print}' README.md)"
	if [[ -z "$status_paragraph" ]]; then
		fail_gate "README.md has no status line" "README.md"
	else
		if ! printf '%s\n' "$status_paragraph" | grep -qF "v${package_version}"; then
			fail_gate "README.md status line does not show v${package_version}" "README.md"
		fi
		while IFS= read -r token; do
			case "$token" in
				"v${package_version}"|"1.0.0"|"v1.0.0") ;;
				*) fail_gate "README.md status line also shows ${token}" "README.md" ;;
			esac
		done < <(printf '%s\n' "$status_paragraph" | grep -oE "${version_token_pattern}" || true)
	fi

	hero_text="$(grep -oE '<text[^>]*>[^<]*</text>' assets/readme/hero.svg | tr '\n' ' ')"
	printf '%s\n' "$hero_text" | grep -qF "v${package_version}" ||
		fail_gate "assets/readme/hero.svg does not show v${package_version}" "assets/readme/hero.svg"
	while IFS= read -r token; do
		[[ "$token" == "v${package_version}" ]] ||
			fail_gate "assets/readme/hero.svg also shows ${token}" "assets/readme/hero.svg"
	done < <(printf '%s\n' "$hero_text" | grep -oE "${version_token_pattern}" || true)
	if printf '%s\n' "$hero_text" | grep -qE 'VS Code[^<]*[0-9]+\.[0-9]+'; then
		fail_gate "assets/readme/hero.svg shows a host version in the badge row" "assets/readme/hero.svg"
	fi

	grep -qE '^## \[Unreleased\]' CHANGELOG.md ||
		fail_gate "CHANGELOG.md has no Unreleased section" "CHANGELOG.md"
	changelog_entry="$(grep -m1 -E "^#+ \[${package_version}\]" CHANGELOG.md || true)"
	[[ -n "$changelog_entry" ]] ||
		fail_gate "CHANGELOG.md has no [${package_version}] entry" "CHANGELOG.md"

	lock_svg="$(awk '$1=="svg"{print $2}' assets/readme/hero.lock 2>/dev/null || true)"
	lock_png="$(awk '$1=="png"{print $2}' assets/readme/hero.lock 2>/dev/null || true)"
	if [[ -z "$lock_svg" || -z "$lock_png" ]]; then
		fail_gate "assets/readme/hero.lock is missing" "assets/readme/hero.lock"
	else
		[[ "$(shasum -a 256 assets/readme/hero.svg | awk '{print $1}')" == "$lock_svg" ]] ||
			fail_gate "assets/readme/hero.svg changed without regenerating hero.png; run pnpm run render:hero" "assets/readme/hero.svg"
		[[ "$(shasum -a 256 assets/readme/hero.png | awk '{print $1}')" == "$lock_png" ]] ||
			fail_gate "assets/readme/hero.png does not match assets/readme/hero.lock; run pnpm run render:hero" "assets/readme/hero.png"
	fi
}

check_version_gate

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
# The scan base is the integration branch this branch descends from. A branch
# that descends from develop is compared against develop, which covers the whole
# delivery instead of only the commits that are not pushed yet. A master
# delivery branch descends from master and not from develop: comparing it with
# develop would report the develop-side AI files as if this branch had
# introduced them.
has_develop=false
has_master=false
git rev-parse --verify origin/develop >/dev/null 2>&1 && has_develop=true
git rev-parse --verify origin/master >/dev/null 2>&1 && has_master=true

if ${has_develop} && git merge-base --is-ancestor origin/develop HEAD 2>/dev/null; then
	base="origin/develop"
elif ${has_master} && git merge-base --is-ancestor origin/master HEAD 2>/dev/null; then
	base="origin/master"
elif ${has_develop} && ${has_master}; then
	# Neither integration branch is an ancestor: the branch is behind develop or
	# is a master delivery built on an older master. The fork point tells the two
	# lines apart: if master's fork point is an ancestor of develop's, this
	# branch sits on the develop line.
	merge_base_develop="$(git merge-base HEAD origin/develop)"
	merge_base_master="$(git merge-base HEAD origin/master)"
	if [[ "${merge_base_develop}" == "${merge_base_master}" ]] ||
		git merge-base --is-ancestor "${merge_base_master}" "${merge_base_develop}" 2>/dev/null; then
		base="origin/develop"
	else
		base="origin/master"
	fi
elif ${has_develop}; then
	base="origin/develop"
elif ${has_master}; then
	base="origin/master"
elif git rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' >/dev/null 2>&1; then
	base="@{upstream}"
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

if [[ ${#gate_failures[@]} -gt 0 ]]; then
	echo "Version gate failed with ${#gate_failures[@]} problem(s); the privacy scan above still ran." >&2
	exit 1
fi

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
