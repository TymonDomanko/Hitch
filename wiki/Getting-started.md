# Getting started (new group)

Each group runs its **own copy** of the tool on its own free Cloudflare account. Your data stays yours and is never shared with other groups. Allow about 15 minutes.

## Try it first
The **demo site** is a pretend group you can sign into as an admin, leader or viewer with no sign-up. It resets every night, so play freely. Open it with this button:

[![Try the demo](https://raw.githubusercontent.com/TymonDomanko/scout-inventory/main/docs/try-demo.svg)](https://scout-inventory-demo.tdomanko.workers.dev)

 In any group, **Settings → Take the tour** shows a short guided tour of the main screens.

## 1. Deploy
1. Make a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and a free [GitHub account](https://github.com/signup) if you don't have them.
2. Press the **Deploy to Cloudflare** button at the top of the [README](https://github.com/TymonDomanko/scout-inventory#readme).
3. Sign in, connect GitHub when asked, and accept the defaults. Cloudflare copies the project into your GitHub, creates your database and publishes the site.
4. When it finishes it shows your address, e.g. `https://scout-inventory.<your-name>.workers.dev`. Bookmark it.

## 2. Create your group
Open the address **straight away**: the first person to visit creates the group and becomes the admin. Enter your group name, your time zone (it's filled in from your browser and decides when the daily email goes out), your name, an email and a password. Admins then see a **Getting started** checklist on the dashboard that ticks itself off; **Hide** removes it. The group name can be changed later in Settings → Rename group.

## 3. Invite your leaders
**Settings → Team**: make a one-off invite link per person, or a **shared link** for a whole leader team (leaders or viewers only; it has an expiry and a sign-up limit). Parents or young leaders can be **viewers**.

## 4. Add your gear
**Items → + Add item** for each thing you own. Tips:
- Use **Track each one individually** for things you want to label with a QR code (tents, trailers, boats).
- Make **kits** for common trips so mass bookings are quick.
- Print QR labels from **🏷 QR labels**.

## 5. Optional extras
- **Email summary and overdue reminders**: [Email setup](Email-setup). Needs a Google Workspace mailbox or a free Resend key.
- **Install on phones:** open the site in the phone's browser and choose "Add to Home Screen".
- **Your own domain:** Cloudflare dashboard → Workers → your worker → Settings → Domains.
- **Backups:** Settings → Export, now and then.

## Getting updates
Your copy doesn't change by itself. When a new version is released, open your GitHub copy and use **Sync fork** (or merge the upstream repository). If your GitHub copy is connected to Cloudflare, it redeploys automatically after the sync.

## Cost
Cloudflare's free tier is far more than a scout group uses, so the cost is $0. See [Setup](Setup) for limits.
