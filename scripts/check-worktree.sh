#!/usr/bin/env bash
set -euo pipefail

# The primary worktree must stay on develop; linked worktrees may be on branch types
# permitted by AGENTS.md §2 (feature/fix/hotfix/release), never detached.
main_worktree="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
if [[ -z "${main_worktree}" ]]; then
	echo "Cannot determine the primary worktree from git worktree list." >&2
	exit 1
fi

main_branch="$(git -C "${main_worktree}" branch --show-current)"
if [[ "${main_branch}" != "develop" ]]; then
	echo "Primary worktree ${main_worktree} is on '${main_branch:-detached}'; it must stay on 'develop'." >&2
	exit 1
fi

current_branch="$(git branch --show-current)"
if [[ -z "${current_branch}" ]]; then
	echo "Current worktree is on a detached HEAD; check out a feature/fix/hotfix/release branch." >&2
	exit 1
fi

current_worktree="$(git rev-parse --show-toplevel)"
if [[ "${current_worktree}" == "${main_worktree}" ]]; then
	if [[ "${current_branch}" != "develop" ]]; then
		echo "Primary worktree must be on develop, found '${current_branch}'." >&2
		exit 1
	fi
else
	case "${current_branch}" in
		feature/*|fix/*|hotfix/*|release/*) ;;
		*)
			echo "Linked worktree branch '${current_branch}' must use feature/fix/hotfix/release prefix." >&2
			exit 1
			;;
	esac
fi

echo "Worktree guard passed: primary=${main_branch} current=${current_branch}."
