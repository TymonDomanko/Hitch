#!/usr/bin/env bash
# Tests scripts/auto-update.sh against throwaway local repos (no network).
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd); T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
cd "$T"; git init -q --bare -b main upstream.git
git clone -q upstream.git work 2>/dev/null; cd work; git checkout -q -b main
mkdir -p .github/workflows public; echo 'name = "app"' > wrangler.toml; echo v1 > public/app.js; echo ci1 > .github/workflows/ci.yml
git add -A; git commit -qm v1; git push -q origin main
run() { (cd "$1" && UPSTREAM_URL="$T/upstream.git" bash "$ROOT/scripts/auto-update.sh"); }
n=0; ok() { n=$((n+1)); echo "ok - $1 $n"; }
# related copy (a fork-style clone with its own origin), with its own database id in wrangler.toml
cd "$T"; git clone -q upstream.git fork 2>/dev/null; git init -q --bare -b main fork-origin.git
git -C fork remote set-url origin "$T/fork-origin.git"; git -C fork checkout -q main 2>/dev/null || true
echo 'name = "app"
database_id = "mine"' > fork/wrangler.toml; git -C fork commit -qam "my db"; git -C fork push -q origin main
# upstream moves on: code change, workflow change, config change
cd "$T/work"; echo v2 > public/app.js; echo ci2 > .github/workflows/ci.yml; echo 'name = "app"
cron = "x"' > wrangler.toml; git commit -qam v2; git push -q origin main
run "$T/fork" | grep -q "Updated" ; ok "related copy updates"
grep -q v2 "$T/fork/public/app.js"; ok "code was updated"
grep -q 'database_id = "mine"' "$T/fork/wrangler.toml"; ok "own wrangler.toml kept"
grep -q ci1 "$T/fork/.github/workflows/ci.yml"; ok "own workflows kept"
run "$T/fork" | grep -q "up to date"; ok "second run does nothing"
# conflict: copy edits the same line upstream later changes
echo mine > "$T/fork/public/app.js"; git -C "$T/fork" commit -qam "local edit"
cd "$T/work"; echo v3 > public/app.js; git commit -qam v3; git push -q origin main
set +e; run "$T/fork" > "$T/out.txt"; rc=$?; set -e
[ $rc -eq 2 ]; ok "conflict is reported (exit 2)"
[ "$(cat "$T/fork/public/app.js")" = mine ] && [ -z "$(git -C "$T/fork" status --porcelain)" ]; ok "conflict leaves the copy untouched"
# unrelated history (a copy, not a fork)
cd "$T"; mkdir copy; cd copy; git init -q -b main; echo old > public.txt; echo 'name = "app"
database_id = "copy"' > wrangler.toml; mkdir -p .github/workflows; echo mycopy > .github/workflows/w.yml; git add -A; git commit -qm init
git init -q --bare -b main "$T/copy-origin.git"; git remote add origin "$T/copy-origin.git"; git push -q origin main
run "$T/copy" | grep -q "Updated"; ok "unrelated copy updates"
grep -q v3 "$T/copy/public/app.js"; ok "files copied over"
grep -q 'database_id = "copy"' "$T/copy/wrangler.toml" && [ "$(cat "$T/copy/.github/workflows/w.yml")" = mycopy ] && [ ! -e "$T/copy/.github/workflows/ci.yml" ]; ok "copy keeps its config and workflows"
echo "$n auto-update checks passed"
