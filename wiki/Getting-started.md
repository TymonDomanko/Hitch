# Getting started (new group)

Each group runs its **own copy** of the tool on its own free Cloudflare account. Your data stays yours and is never shared with other groups. Allow about 15 minutes.

## Try it first
The **demo site** is a pretend group you can sign into as an admin, leader or viewer with no sign-up. It resets every night, so play freely. Open it with this button:

[![Try the demo](https://raw.githubusercontent.com/TymonDomanko/hitch/main/docs/try-demo.svg)](https://hitch-demo.tdomanko.workers.dev)

In any group, **Settings → Take the tour** shows a short guided tour of the main screens.

## 1. Deploy
1. Make a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and a free [GitHub account](https://github.com/signup) if you don't have them.
2. Press the **Deploy to Cloudflare** button at the top of the [README](https://github.com/TymonDomanko/Hitch#readme).
3. Sign in, connect GitHub when asked, and accept the defaults. Cloudflare copies the project into your GitHub, creates your database and publishes the site.
4. When it finishes it shows your address, e.g. `https://hitch.<your-name>.workers.dev`. Bookmark it.

## 2. Create your group
Open the address **straight away**: the first person to visit creates the group and becomes the admin. Enter your group name, your time zone (it's filled in from your browser and decides when the daily email goes out), your name, an email and a password. Admins then see a **Getting started** checklist on the dashboard that ticks itself off; **Hide** removes it. The group name can be changed later in Settings → Rename group.

## 3. Turn on automatic updates
The Deploy button leaves out the file that keeps your copy up to date, so add it once. It takes about two minutes.

1. Open your copy on GitHub. It's in your own account, usually `https://github.com/<your-GitHub-name>/hitch`.
2. Press **Add file → Create new file** and type this as the name: `.github/workflows/auto-update.yml`
3. Open [the original file](https://github.com/TymonDomanko/Hitch/blob/main/.github/workflows/auto-update.yml), press its **Copy raw file** button and paste it into yours. Don't change anything.
4. Press **Commit changes**, keeping "Commit directly to the `main` branch".
5. Check it works: **Actions → Update from upstream → Run workflow**. If GitHub asks you to enable workflows first, do. A green tick means you're done.

See [Updates](Updates) for how it works and how to turn it off.

## 4. Invite your leaders
**Settings → Team**: make a one-off invite link per person, or a **shared link** for a whole leader team (leaders or viewers only; it has an expiry and a sign-up limit). Parents or young leaders can be **viewers**.

## 5. Add your gear
**Items → + Add item** for each thing you own. Tips:
- Use **Track each one individually** for things you want to label with a QR code (tents, trailers, boats).
- Make **kits** for common trips so mass bookings are quick.
- Print QR labels from **🏷 QR labels**.

## 6. Optional extras
- **Email summary and overdue reminders**: [Email setup](Email-setup). Needs a Google Workspace mailbox or a free Resend key.
- **Install on phones:** open the site in the phone's browser and choose "Add to Home Screen".
- **Your own web address:** [Custom domain](Custom-domain). Decide before printing QR labels, because they contain the address.
- **Backups** are taken every night (Settings → Automatic backups). Download one now and then to keep a copy outside Cloudflare.

## Getting updates
Once you've done step 3, your copy updates itself every night from the original project's released version (`main`). If it ever falls behind, admins see a notice on the Home page. See [Updates](Updates).

## Cost
Cloudflare's free tier is far more than a scout group uses, so the cost is $0. See [Setup](Setup) for limits.
