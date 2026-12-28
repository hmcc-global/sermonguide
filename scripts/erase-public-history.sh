#!/usr/bin/env bash
# PERMANENT. Rewrites this public repo's history so that transcripts/ and inbox/ were
# never in it. Practises on a copy unless told otherwise:
#
#   scripts/erase-public-history.sh            practise; changes nothing on GitHub
#   scripts/erase-public-history.sh --erase    really do it, after asking
#
# Run scripts/move-to-private.sh and merge its pull request first. Afterwards:
#   - everyone with a copy of the repo must delete it and clone again;
#   - close open pull requests, whose branches still hold the old history;
#   - ask GitHub Support to clear cached views and pull-request copies. Until they do,
#     someone with an old link can still open a transcript.
# Copies that other people already made cannot be recalled.
set -euo pipefail

root="$(git rev-parse --show-toplevel)"
url="$(git -C "$root" remote get-url origin)"
keep="${BACKUP_DIR:-$HOME}/sermonguide-before-erase-$(date +%Y%m%d-%H%M%S).git"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "Copying $url ..."
git clone -q --mirror "$url" "$work/repo.git"
cd "$work/repo.git"
# Pull-request copies belong to GitHub and can't be pushed.
git for-each-ref --format='delete %(refname)' refs/pull | git update-ref --stdin

if git ls-tree -r --name-only main | grep -qE '^(transcripts|inbox)/'; then
  echo "Note: main still has transcripts or waiting sermons. They would be removed too."
  [ "${1:-}" != "--erase" ] || { echo "Run scripts/move-to-private.sh and merge its pull request first."; exit 1; }
fi

others() { git ls-tree -r "$1" | grep -vE $'\t(transcripts|inbox)/'; }
others main > "$work/before"
FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch -f --prune-empty \
  --index-filter 'git rm -r -q --cached --ignore-unmatch transcripts inbox' \
  --tag-name-filter cat -- --all > "$work/log" 2>&1 || { tail -5 "$work/log"; exit 1; }
git for-each-ref --format='delete %(refname)' refs/original | git update-ref --stdin

left="$(git log --all --format= --name-only -- transcripts inbox | sort -u | wc -l | tr -d ' ')"
[ "$left" = 0 ] || { echo "$left private files are still in the history. Stopping."; exit 1; }
others main | cmp -s - "$work/before" || { echo "Other files changed. Stopping."; exit 1; }
echo "The practice run worked: no transcripts left in the history, every other file unchanged."

if [ "${1:-}" != "--erase" ]; then
  echo "Nothing was changed on GitHub. Add --erase to do it for real."
  exit 0
fi

echo
echo "This will PERMANENTLY rewrite $url."
read -r -p 'Type "erase the history" to go ahead: ' answer
[ "$answer" = "erase the history" ] || { echo "Stopped. Nothing was changed."; exit 1; }
git clone -q --mirror "$url" "$keep"
echo "A full copy of the old history is in $keep. It holds the transcripts, so keep it private or delete it."
git push --force --all origin
git push --force --tags origin
echo "Done. Now ask GitHub Support to clear cached views: https://support.github.com/request"
