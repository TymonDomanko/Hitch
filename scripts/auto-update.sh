#!/usr/bin/env bash
# Pulls the latest released code (the upstream "main" branch) into this copy of the app and pushes it.
# Exit codes: 0 updated or already up to date, 2 needs a person (conflict), 3 could not reach upstream, 4 could not push.
set -u
UP="${UPSTREAM_URL:-https://github.com/TymonDomanko/hitch.git}"
BR="${UPSTREAM_BRANCH:-main}"
git config user.name "${GIT_AUTHOR_NAME:-github-actions[bot]}"
git config user.email "${GIT_AUTHOR_EMAIL:-41898282+github-actions[bot]@users.noreply.github.com}"
git remote remove upstream 2>/dev/null; git remote add upstream "$UP"
git fetch -q upstream "$BR" || { echo "Could not reach $UP"; exit 3; }
TIP=$(git rev-parse FETCH_HEAD)
if git merge-base --is-ancestor "$TIP" HEAD; then echo "Already up to date."; exit 0; fi

# This copy's own settings always win: wrangler.toml (database, cron) and the workflow files
# (a workflow can't change its own workflows with the built-in token).
git config merge.ours.driver true
mkdir -p .git/info; grep -q '^wrangler.toml' .git/info/attributes 2>/dev/null || echo 'wrangler.toml merge=ours' >> .git/info/attributes

CLASH="The update conflicts with changes made in this copy, so nothing was changed. Merge $UP ($BR) by hand (Sync fork if your repository has that button, otherwise git fetch and git merge)."
# put this copy's own settings back, and leave out any workflow files the update added
keep_own() { git rm -rfq --ignore-unmatch .github wrangler.toml; for f in .github wrangler.toml; do git cat-file -e "HEAD:$f" 2>/dev/null && git checkout HEAD -- "$f"; done; return 0; }
# after a merge (given its exit code): only a clash in the app's own files matters
settle() {
  [ "$1" -le 1 ] && keep_own > /dev/null 2>&1 && [ -z "$(git ls-files -u)" ] && return 0
  git merge --abort 2>/dev/null; git reset -q --hard HEAD; echo "$CLASH"; exit 2
}
MSG="Update from upstream $BR"
if BASE=$(git merge-base HEAD "$TIP" 2>/dev/null); then
  if [ -z "$(git log -1 --format=%h "HEAD..$TIP" -- .github/workflows)" ]; then
    git merge --no-commit --no-ff "$TIP" > /dev/null 2>&1; settle $?; git commit -q -m "$MSG"
  else
    # GitHub refuses a push from a workflow if any commit in it touches workflow files, even when the result doesn't. So
    # bring in the changes as one commit of our own, and note how far we got, as git can't tell that from the history.
    LAST=$(git log -1 --grep='^Upstream-commit: ' --format=%B | sed -n 's/^Upstream-commit: //p' | tail -n 1)
    if [ -n "$LAST" ] && git merge-base --is-ancestor "$LAST" "$TIP" 2>/dev/null && git merge-base --is-ancestor "$BASE" "$LAST" 2>/dev/null; then BASE=$LAST; fi
    [ "$BASE" = "$TIP" ] && { echo "Already up to date."; exit 0; }
    git merge-recursive "$BASE" -- HEAD "$TIP" > /dev/null 2>&1; settle $?; git commit -q --allow-empty -m "$MSG" -m "Upstream-commit: $TIP"
  fi
else
  # The copy has its own history (not a fork), so copy the released files over the top.
  git ls-tree -r --name-only "$TIP" | grep -v -e '^\.github/' -e '^wrangler\.toml$' | xargs -d '\n' git checkout "$TIP" -- || { echo "Could not copy the update."; exit 2; }
  git diff --cached --quiet && { echo "Already up to date."; exit 0; }
  git commit -q -m "$MSG"
fi
git push -q origin HEAD || { echo "Could not push the update."; exit 4; }
echo "Updated to ${TIP:0:7}."
