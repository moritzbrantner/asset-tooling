#!/usr/bin/env bash
# Publishes a kit of a moenarch-games/kit-* repository (docs/kits-in-games.md): run it there, on an up-to-date main.
#
#   ../asset-tooling/scripts/publish-kit.sh <name>
#
# It takes the files that the kit's script wrote to assets/kits/<name>. They become a release of their own, <name>-v<N>,
# which never changes, and replace those of <name>, the newest build under one address. Renovate moves the pins of games
# from one <name>-v<N> to the next (renovate/asset-releases.json). A build that <name>-v<N> already holds adds nothing.
# What is new or changed goes to the owner's Production Studio (docs/production-studio-submission.md).
set -euo pipefail
name="${1:?usage: publish-kit.sh <name>}"
built="$PWD/assets/kits/$name"
[[ -f "kits/$name.ts" && -f "$built/lineage.json" ]] || { echo "$name is not built here: bun kits/$name.ts" >&2; exit 1; }
git fetch --quiet origin main
if [[ -n "$(git status --porcelain -- kits)" || "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]]; then
  echo "publish what is merged: main, with nothing changed in kits/" >&2
  exit 1
fi
repository="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

cp "$built"/* "$work/"
(cd "$work" && export LC_ALL=C && sha256sum -- * > "$work.sums" && mv "$work.sums" SHA256SUMS && sha256sum SHA256SUMS > SHA256SUMS.sha256)
files=()
for file in "$work"/*; do [[ "${file##*/}" == SHA256SUMS* ]] || files+=("$file"); done

# In batches: GitHub limits how fast files are added, and some kits have hundreds.
upload() {
  local i
  for ((i = 0; i < ${#files[@]}; i += 40)); do
    ((i == 0)) || sleep 45
    gh release upload "$1" "${files[@]:i:40}" --clobber --repo "$repository"
  done
}

newest="$(gh release list --repo "$repository" --limit 1000 --json tagName --jq '.[].tagName' | sed -nE "s/^$name-v([0-9]+)$/\1/p" | sort -n | tail -1)"
if [[ -n "$newest" ]] && gh release download "$name-v$newest" --repo "$repository" --pattern SHA256SUMS --output - | cmp --silent - "$work/SHA256SUMS"; then
  echo "$name-v$newest already holds this build"
else
  version="$name-v$(( ${newest:-0} + 1 ))"
  gh release create "$version" --repo "$repository" --latest=false --title "$version" \
    --notes "One build of \`$name\`, which stays as it is. Guide: https://github.com/$repository/blob/main/kits/$name.md"
  upload "$version"
  # The checksum of the list comes last: Renovate moves no pin to a version that is still being filled.
  gh release upload "$version" "$work/SHA256SUMS" --repo "$repository"
  gh release upload "$version" "$work/SHA256SUMS.sha256" --repo "$repository"
  review=1
fi
gh release view "$name" --repo "$repository" --json tagName >/dev/null 2>&1 ||
  gh release create "$name" --repo "$repository" --latest=false --title "$name" \
    --notes "The newest build of \`$name\`, replaced in place; \`$name-v<N>\` are the builds that stay. Guide: https://github.com/$repository/blob/main/kits/$name.md"
upload "$name"

# The studio's token is a secret of asset-tooling, so a workflow there hands the build in.
[[ -z "${review:-}" ]] || gh workflow run production-studio-kit.yml --repo moritzbrantner/asset-tooling \
  -f repository="$repository" -f release="$name" -f against="${newest:+$name-v$newest}"
