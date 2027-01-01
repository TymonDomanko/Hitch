# Hitch

**Hitch: gear management for scout groups.** A shared inventory, booking and maintenance tracker. Know what gear you own, who has it, when it's due back and what needs fixing, from any phone or computer, with a separate login for every leader.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/TymonDomanko/Hitch) [![Try the demo](https://raw.githubusercontent.com/TymonDomanko/hitch/main/docs/try-demo.svg)](https://hitch-demo.tdomanko.workers.dev)

- **Try the demo:** sign in as an admin, leader or viewer with no sign-up. It's a pretend group and resets every night.
- **Deploy your own:** the Deploy to Cloudflare button copies the project into your own GitHub and Cloudflare accounts, creates your own database and publishes your own site. No terminal needed, and your data stays in your account.

## What it does
- **Bookings and a calendar** for patrols, events or individuals, with repeat bookings, over-booking blocked, mass booking, and standard kits for common trips (e.g. a patrol camp kit).
- **Check-out and return**, one item or a whole camp at a time, with return checklists, damage reporting and partial returns.
- **Alerts and reminders:** overdue returns, low stock, bookings that aren't ready, expiring registration and insurance, plus an optional daily email summary and reminders to the person responsible.
- **Maintenance** lists and recurring tasks, with units taken out of service until they're fixed, and what repairs have cost.
- **Scanning:** keep the phone camera open and scan gear out and back in, by QR label or existing barcode.
- **Stocktake:** pick a date nobody can book over, count by phone, and see what's missing.
- **Numbered items with QR labels** (every tent, trailer or boat has its own page), plus trailers and boats with registration dates and a named driver or skipper.
- **Gas bottles and other consumables** tracked by state (Full / Partial / Empty), with warnings when too few are ready for an upcoming booking.
- **Printable packing lists and category sheets**, item values and purchase dates, and CSV and JSON backups.
- **Roles:** admins, leaders (can book gear and add items) and viewers (read only), joined by invite links.
- Installs on phones like an app. Runs on Cloudflare's free tier, so there's no server to look after and no running cost.

## Get started
1. Press **Deploy to Cloudflare** above (or try the demo first).
2. Open your new site straight away. The first person to visit creates the group and becomes the admin.
3. Invite your leaders from **Settings → Team** and add your gear. The dashboard has a short checklist and a guided tour.

## Documentation
Everything else is on the **[wiki](https://github.com/TymonDomanko/hitch/wiki)**:
- [Getting started](https://github.com/TymonDomanko/hitch/wiki/Getting-started): deploying and setting up a new group.
- [Walkthrough](https://github.com/TymonDomanko/hitch/wiki/Walkthrough): adding items, booking, checking out and returning.
- [Usage guide](https://github.com/TymonDomanko/hitch/wiki/Usage-guide) and [Feature reference](https://github.com/TymonDomanko/hitch/wiki/Feature-reference): every feature.
- [Email setup](https://github.com/TymonDomanko/hitch/wiki/Email-setup): the daily summary and reminders through Google Workspace or Resend.
- [Custom domain](https://github.com/TymonDomanko/hitch/wiki/Custom-domain): use your own web address.
- [Trailers and boats](https://github.com/TymonDomanko/hitch/wiki/Trailers-and-boats), [Importing items](https://github.com/TymonDomanko/hitch/wiki/Importing-items), [Calendar feed](https://github.com/TymonDomanko/hitch/wiki/Calendar-feed), [Other calendars](https://github.com/TymonDomanko/hitch/wiki/Other-calendars), [Photos](https://github.com/TymonDomanko/hitch/wiki/Photos), [Updates](https://github.com/TymonDomanko/hitch/wiki/Updates) and [Troubleshooting](https://github.com/TymonDomanko/hitch/wiki/Troubleshooting).

## Staying up to date
Once automatic updates are [turned on](https://github.com/TymonDomanko/hitch/wiki/Getting-started#3-turn-on-automatic-updates) (one file to add after deploying), a group's copy updates itself every night from the released version, and keeps its own settings and data. See the [Updates](https://github.com/TymonDomanko/hitch/wiki/Updates) page for how it works and how to turn it off.

## For developers
- `public/` is the site (plain JavaScript, no build step), `src/worker.js` is the API, and `public/logic.js` holds the shared logic. The inventory is stored as one JSON document in Cloudflare D1.
- Run locally: `npm install`, then `npm run dev` (http://localhost:8787). Tests: `npm test`, plus four that need a running server, listed under [Setup](https://github.com/TymonDomanko/hitch/wiki/Setup#running-locally).
- The **demo** is a second deployment of the same code in demo mode (`wrangler.toml` → `[env.demo]`, `npm run deploy:demo`): sample data reset nightly and risky actions locked.
- **Branches:** `main` is the released version, which the live site, the demo and every copy follow. Work happens on `develop`; release by opening a pull request from `develop` into `main`. Pushes to `develop` publish a preview site; pushes to `main` deploy, and the `wiki/` folder is published to the wiki.
- Released under the [MIT licence](LICENSE).
