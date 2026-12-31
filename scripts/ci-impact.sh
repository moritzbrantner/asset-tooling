#!/usr/bin/env bash
# Lists a pull request's or a push's changed paths for scripts/ci-plan.ts, which picks the Validate jobs they can affect.
# The nightly schedule and a manual dispatch run everything.
set -euo pipefail

plan() {
  bun "$(dirname "$0")/ci-plan.ts" "$@" >> "$GITHUB_OUTPUT"
}

# The catalog manifests as they were before the change, under $RUNNER_TEMP/catalog-before, so the plan can tell which
# entries changed and pick only the suites that use them (#1340). package.json lies beside them, for a change of its
# `exports` alone (#1453). `$1` lists the changed paths; the rest is the
# command that prints one file's old content. A manifest that cannot be fetched is left out and then counts as
# changed as a whole, as before.
CATALOG_BEFORE="$RUNNER_TEMP/catalog-before"
catalog_before() {
  local changed=$1 file
  shift
  mkdir -p "$CATALOG_BEFORE/catalog"
  for file in catalog/storage.json catalog/sources.json package.json; do
    grep -qxF "$file" "$changed" || continue
    if ! "$@" "$file" > "$CATALOG_BEFORE/$file" 2>/dev/null; then
      rm -f "$CATALOG_BEFORE/$file"
    fi
  done
}

before_push() {
  git show "$BEFORE:$1"
}

# The pull request's base. Entries other pull requests added to the base since the branch was cut are in both the
# base and the merge result, so only this pull request's entries differ.
before_pull_request() {
  [[ -n "${BASE_SHA:-}" ]] || return 1
  gh api -H 'Accept: application/vnd.github.raw+json' "repos/$GITHUB_REPOSITORY/contents/$1?ref=$BASE_SHA"
}

if [[ "$GITHUB_EVENT_NAME" == 'push' ]]; then
  # A push plans from its own diff, like a pull request (#574). A new branch, or a force push whose parent the
  # checkout does not hold, runs everything; so does an empty diff.
  if [[ -z "${BEFORE:-}" || "$BEFORE" =~ ^0+$ ]] || ! git cat-file -e "$BEFORE^{commit}" 2>/dev/null; then
    plan --branch --all
    exit 0
  fi
  # Without rename detection a moved file lists both its old and its new path.
  git diff --no-renames --name-only "$BEFORE" "$GITHUB_SHA" > "$RUNNER_TEMP/push-changed-paths"
  catalog_before "$RUNNER_TEMP/push-changed-paths" before_push
  plan --branch --catalog-before "$CATALOG_BEFORE" --changed "$RUNNER_TEMP/push-changed-paths"
  exit 0
fi

if [[ "$GITHUB_EVENT_NAME" != 'pull_request' ]]; then
  plan --branch --all
  exit 0
fi

# GitHub caps PR-file enumeration and workflow path filters at 3,000.
# Incomplete file lists must not skip acceptance checks.
if [[ ! "$PR_CHANGED_FILES" =~ ^[0-9]+$ ]] || (( PR_CHANGED_FILES >= 3000 )); then
  plan --all
  exit 0
fi

gh api --paginate "repos/$GITHUB_REPOSITORY/pulls/$PR_NUMBER/files?per_page=100" \
  --jq '.[] | [.filename, (.previous_filename // "")] | @tsv' > "$RUNNER_TEMP/pr-files.tsv"
if (( $(wc -l < "$RUNNER_TEMP/pr-files.tsv") != PR_CHANGED_FILES )) || (( PR_CHANGED_FILES == 0 )); then
  plan --all
  exit 0
fi

# Renames include the removed path as well as the new path.
awk -F '\t' '{ print $1; if ($2 != "") print $2 }' "$RUNNER_TEMP/pr-files.tsv" > "$RUNNER_TEMP/pr-changed-paths"
catalog_before "$RUNNER_TEMP/pr-changed-paths" before_pull_request
plan --catalog-before "$CATALOG_BEFORE" --changed "$RUNNER_TEMP/pr-changed-paths"
