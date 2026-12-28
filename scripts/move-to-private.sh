#!/usr/bin/env bash
# Copies transcripts and waiting sermons into a private repo, then opens a pull
# request that removes them from this public one.
#
#   scripts/move-to-private.sh OWNER/PRIVATE-REPO
#
# Safe to run again. It does not erase old versions from the public history; that is
# scripts/erase-public-history.sh.
set -euo pipefail

private="${1:?Usage: scripts/move-to-private.sh OWNER/PRIVATE-REPO}"
public="$(gh repo view --json nameWithOwner -q .nameWithOwner)"
[ "$private" != "$public" ] || { echo "That is the public repo."; exit 1; }
if [ "$(gh repo view "$private" --json visibility -q .visibility)" != "PRIVATE" ]; then
  echo "$private is not private. Nothing was copied."
  exit 1
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
gh repo clone "$public" "$work/public" -- -q --depth 1
gh repo clone "$private" "$work/private" -- -q

for folder in transcripts inbox; do
  [ -d "$work/public/$folder" ] || continue
  mkdir -p "$work/private/$folder"
  # -n: anything already in the private repo is newer, so leave it alone.
  cp -Rn "$work/public/$folder/." "$work/private/$folder/" || true
done
cd "$work/private"
git add -A
git diff --cached --quiet || git commit -qm "Bring over transcripts and waiting sermons"
git push -q origin HEAD:main

# Only remove what is confirmed to be in the private repo on GitHub.
git fetch -q origin main
cd "$work/public"
for file in $(git ls-files transcripts inbox); do
  git -C "$work/private" cat-file -e "origin/main:$file" || { echo "Missing from $private: $file"; exit 1; }
done
branch="move-transcripts-to-private"
git switch -qc "$branch"
git rm -rq --ignore-unmatch transcripts inbox
git diff --cached --quiet && { echo "Nothing left to remove."; exit 0; }
git commit -qm "Move transcripts to private storage"
git push -qf origin "$branch"
gh pr create --repo "$public" --head "$branch" --title "Move transcripts to private storage" \
  --body "Every file removed here is already in the private repo. Old versions remain in this repo's history until it is erased."
