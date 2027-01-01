# Updates

## For groups running their own copy
**Automatic updates need one file that the Deploy to Cloudflare button doesn't copy.** If your copy doesn't have `.github/workflows/auto-update.yml`, it isn't updating: follow [Turn on automatic updates](Getting-started#3-turn-on-automatic-updates) once. You only need that one file, not the others in the same folder.

With it in place, your copy checks the original project **once a day** (around 3am UTC) and pulls in the latest **released** version, which is its `main` branch. Changes still being worked on are not released, so you only ever receive finished, tested versions. When an update is applied your site redeploys by itself and any database changes are applied automatically.

What it will and won't touch:
- Your `wrangler.toml` (your database, cron schedule) and your workflow files are **never overwritten**.
- Your data is never touched. It lives in your Cloudflare database, not in the code.
- If you changed the code yourself and an update clashes with it, nothing is changed and an **issue** is opened in your repo ("Update from the original project needs attention"). The issue explains how to fix it: press **Sync fork** if your repo has that button (copies made with the Deploy button usually don't), otherwise merge the original `main` by hand with `git remote add upstream https://github.com/TymonDomanko/hitch.git`, `git fetch upstream main`, `git merge upstream/main`, then push. Your site keeps running its current version meanwhile.

**Run it now:** repo → Actions → "Update from upstream" → Run workflow.

**"A newer version of Hitch is available":** admins see this on the Home page when a copy has been behind the released version for two days. Work through these:
1. **Download a backup** first (Settings → Automatic backups). Updates don't touch your data, but it's a good habit.
2. **Is the file there?** Look for `.github/workflows/auto-update.yml` in your repo. If it's missing, [add it](Getting-started#3-turn-on-automatic-updates).
3. **Is it switched off?** GitHub pauses scheduled jobs in public repos after 60 days without activity. Go to Actions → "Update from upstream" and press **Enable workflow** if it's offered. Also check that `AUTO_UPDATE` isn't set to `false`.
4. **Run it:** press **Run workflow**. If it fails, open the run to see why.
5. **Updated on GitHub but not on your site?** Check the latest build in Cloudflare (your worker → Deployments).

To check, your copy asks GitHub for the latest version number once a night. Nothing about your group is sent. **Hide** puts the notice away until the next release. Copies set up before this notice was added won't show it until they've been updated once.

**The run fails with "unexpected EOF while looking for matching":** your copy has an update file from before January 2027, which had a mistake in it. The update itself also failed, and the mistake hid why.
- **If your repo has a Sync fork button:** press it, then **Update branch**. That updates your copy and the file together.
- **Otherwise:** open `.github/workflows/auto-update.yml` in your repo, press the pencil, replace everything with [the current version](https://github.com/TymonDomanko/Hitch/blob/main/.github/workflows/auto-update.yml) and commit. Then run it again.

Newer copies of the file fetch the latest update script each time, so later fixes arrive by themselves. A red cross on a run means the update didn't go through; open **Pull in the latest release** in that run to see why.

**Turn it off:** repo → Settings → Secrets and variables → Actions → Variables → New variable `AUTO_UPDATE` with value `false`. Turn it back on by deleting the variable or setting it to `true`.

Notes: copies made with the Deploy to Cloudflare button are redeployed by Cloudflare when the update is pushed. If you'd rather review changes first, turn automatic updates off and use Sync fork when you choose.

## For the maintainer
- `main` is the released version: the live site, the demo and everyone's copies follow it.
- Work happens on `develop`. Pull requests go into `develop`; to release, open a pull request from `develop` into `main` and merge it once CI is green. CI runs on both branches. Pushes to `main` deploy the live site and the demo; pushes to `develop` only deploy the preview.
- The update script has its own tests (`test/auto-update.test.sh`), which run in CI.

## Previewing upcoming changes
Every push to the `develop` branch also publishes a demo-mode preview at `https://hitch-preview.<your-workers-subdomain>.workers.dev` (example data, reset nightly, no email). Use it to try changes before they are released to `main`.
