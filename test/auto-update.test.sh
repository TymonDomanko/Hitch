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
# GitHub's rule: a workflow may not push any commit that touches workflow files
cat > "$T/fork-origin.git/hooks/pre-receive" <<'HOOK'
#!/bin/bash
while read -r old new ref; do for c in $(git rev-list "$new" --not --all); do git diff-tree -m --no-commit-id --name-only -r "$c" | grep -q '^\.github/workflows/' && { echo "refusing: $c"; exit 1; }; done; done; exit 0
HOOK
chmod +x "$T/fork-origin.git/hooks/pre-receive"; git -C "$T/fork" reset -q --hard origin/main
up() { (cd "$T/work"; git add -A; git commit -qm "$1"; git push -q origin main); }
echo v4 > "$T/work/public/app.js"; echo ci4 > "$T/work/.github/workflows/ci.yml"; echo new > "$T/work/.github/workflows/new.yml"; echo 'name = "app"
cron = "y"' > "$T/work/wrangler.toml"; up v4
run "$T/fork" | grep -q "Updated"; grep -q v4 "$T/fork/public/app.js"; ok "a fork updates when the release changed a workflow file"
grep -q ci1 "$T/fork/.github/workflows/ci.yml" && [ ! -e "$T/fork/.github/workflows/new.yml" ] && grep -q mine "$T/fork/wrangler.toml" && [ -z "$(git -C "$T/fork" status --porcelain)" ]; ok "and keeps its own workflows and config"
run "$T/fork" | grep -q "up to date"; ok "then a second run does nothing"
echo v5 > "$T/work/public/app.js"; up v5; run "$T/fork" | grep -q "Updated"; grep -q v5 "$T/fork/public/app.js"; ok "and the next release to the same lines still applies"
echo mine > "$T/fork/public/app.js"; git -C "$T/fork" commit -qam "local edit"; echo v6 > "$T/work/public/app.js"; up v6
set +e; run "$T/fork" > "$T/out.txt"; rc=$?; set -e; [ $rc -eq 2 ] && [ "$(cat "$T/fork/public/app.js")" = mine ] && [ -z "$(git -C "$T/fork" status --porcelain)" ]; ok "a real clash is still reported and changes nothing"
# every script inside the workflow files must be valid (a stray quote once hid the reason an update failed)
python3 - "$ROOT" <<'PY'
import glob, re, subprocess, sys
for f in glob.glob(sys.argv[1] + '/.github/workflows/*.yml'):
    lines = open(f).read().split('\n'); i = 0
    while i < len(lines):
        m = re.match(r'^(\s*)(?:- )?run: \|', lines[i]); i += 1
        if not m: continue
        body = []
        while i < len(lines) and (not lines[i].strip() or len(lines[i]) - len(lines[i].lstrip()) > len(m.group(1))): body.append(lines[i]); i += 1
        p = subprocess.run(['bash', '-n'], input='\n'.join(body), text=True, capture_output=True)
        if p.returncode or p.stderr: sys.exit(f + ': ' + p.stderr)
PY
ok "scripts in the workflow files are valid"
echo "$n auto-update checks passed"
