#!/usr/bin/env bash
# Replaces upload-artifact (which fills the storage quota).
#   verified upload  -> delete every temporary release of this kind, and old workflow runs (logs), nothing is kept
#   dry run / failed -> keep the files as ONE temporary release so you can download them; old ones are pruned
# usage: keep_release.sh PREFIX WORKFLOW_FILE FILE_OR_GLOB...
PREFIX="$1"; WF="$2"; shift 2
export GH_TOKEN="${GH_TOKEN:-$GITHUB_TOKEN}"
verified=no
if [ -f rendered_videos/upload_verified.json ]; then
  verified=$(node -e "try{const a=JSON.parse(require('fs').readFileSync('rendered_videos/upload_verified.json','utf8'));process.stdout.write(a.length&&a.every(x=>x.ok)?'yes':'no')}catch(e){process.stdout.write('no')}")
fi
echo "upload verified: $verified"
if [ "$verified" = yes ]; then
  gh release list --limit 200 --json tagName -q '.[].tagName' 2>/dev/null | grep "^tmp-$PREFIX-" | xargs -r -I{} gh release delete {} -y --cleanup-tag || true
  # old logs: delete finished runs of this workflow, keep the newest 2 so a fresh problem can still be read
  gh run list --workflow "$WF" --limit 300 --json databaseId,status -q '.[]|select(.status=="completed")|.databaseId' 2>/dev/null | tail -n +3 | xargs -r -n1 gh run delete || true
  echo "temporary releases and old logs cleaned"
  exit 0
fi
shopt -s nullglob
files=()
for g in "$@"; do for f in $g; do [ -f "$f" ] && files+=("$f"); done; done
if [ ${#files[@]} -eq 0 ]; then echo "nothing to keep"; exit 0; fi
TAG="tmp-$PREFIX-$GITHUB_RUN_ID"
gh release create "$TAG" "${files[@]}" --prerelease --title "temporary $TAG" --notes "Kept because no verified upload happened (dry run or failure). Deleted automatically after the next verified upload." || echo "could not create the release"
gh release list --limit 200 --json tagName -q '.[].tagName' 2>/dev/null | grep "^tmp-$PREFIX-" | tail -n +5 | xargs -r -I{} gh release delete {} -y --cleanup-tag || true
exit 0
