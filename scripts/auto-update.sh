#!/usr/bin/env bash
# Pulls the latest released code (the upstream "main" branch) into this copy of the app and pushes it.
# Exit codes: 0 updated or already up to date, 2 needs a person (conflict), 3 could not reach upstream, 4 could not push.
set -u
UP="${UPSTREAM_URL:-https://github.com/TymonDomanko/scout-inventory.git}"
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

if git merge-base HEAD "$TIP" > /dev/null 2>&1; then
  if ! git merge --no-commit --no-ff "$TIP" > /dev/null 2>&1; then
    git merge --abort 2>/dev/null
    echo "The update conflicts with changes made in this copy, so nothing was changed. Merge $UP ($BR) by hand (Sync fork if your repository has that button, otherwise git fetch and git merge)."; exit 2
  fi
  git checkout HEAD -- .github 2>/dev/null; git clean -fdq .github 2>/dev/null
  git diff --cached --quiet && ! git rev-parse -q --verify MERGE_HEAD > /dev/null && { echo "Already up to date."; exit 0; }
  git commit -q -m "Update from upstream $BR"
else
  # The copy has its own history (not a fork), so copy the released files over the top.
  git ls-tree -r --name-only "$TIP" | grep -v -e '^\.github/' -e '^wrangler\.toml$' | xargs -d '\n' git checkout "$TIP" -- || { echo "Could not copy the update."; exit 2; }
  git diff --cached --quiet && { echo "Already up to date."; exit 0; }
  git commit -q -m "Update from upstream $BR"
fi
git push -q origin HEAD || { echo "Could not push the update."; exit 4; }
echo "Updated to ${TIP:0:7}."
