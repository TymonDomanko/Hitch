# Scout Group Inventory

Inventory, booking and maintenance tracker for a scout group – shared between everyone's browsers, with separate logins.

Runs entirely on Cloudflare's **free tier** (one Worker + one D1 database; no servers to look after). A small group uses a tiny fraction of the free limits, so the running cost is **$0**.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/TymonDomanko/scout-inventory) [![Try the demo](https://raw.githubusercontent.com/TymonDomanko/scout-inventory/main/docs/try-demo.svg)](https://scout-inventory-demo.tdomanko.workers.dev)

**Want to look around first?** Press the green button above: sign in as an admin, leader or viewer, no sign-up needed. It resets every night.

**Starting a new group?** Press the button above: it copies this project into your own GitHub and Cloudflare accounts, creates your own database and deploys it. No terminal needed. Then follow [Getting started](wiki/Getting-started.md). Each group has its own copy, so data is never shared between groups. Released under the [MIT licence](LICENSE).

## Features
- **Shared & multi-user** – everyone sees the same live data (updates within ~20 s, or instantly on tab focus). Each action is recorded with who did it.
- **Roles** – *admin* (everything + team + data), *leader* (bookings, items, maintenance), *viewer* (read-only, e.g. parents / young leaders).
- **Invite links** – admin creates a single-use link (7 days) per person; they choose their own name and password. Admins can change roles, reset passwords and remove people.
- **Booking calendar** – month view, filter by item; booked / out / overdue / returned; maintenance due dates.
- **Multiples of an item** – quantities, date-range bookings, over-booking blocked (even when two leaders book at the same moment), partial returns.
- **Level awareness** – in store / out / needs repair / reserved, optional low-stock warning.
- **Alerts** – booked soon, due back, overdue, **booked soon but the previous borrower hasn't returned it**, never collected, low stock, maintenance due. Optional browser notifications.
- **Maintenance on return** – per-item return checklist; damaged units go out of service and onto the maintenance list.
- **Maintenance list + recurring tasks** (e.g. check pegs every 90 days).
- Items tracked by unique name with optional code. Activity log, JSON backup/restore, CSV export. Installable on phones (PWA).

## Deploy (about 10 minutes, once)
You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and Node.js 20+.

```bash
git clone https://github.com/<you>/scout-inventory && cd scout-inventory
npm install
npx wrangler login
npm run deploy      # publishes the site, creates your database on first run, then applies the schema
```
Wrangler prints your address, e.g. `https://scout-inventory.<your-subdomain>.workers.dev`. Open it: the **first person to visit creates the group and becomes admin**, then invites the other leaders from **Settings → Team**. (Do this yourself right after deploying so nobody else can claim it.)

A custom domain can be attached in the Cloudflare dashboard (Workers → scout-inventory → Settings → Domains) if you own one.

### Optional: auto-deploy on every push
In the GitHub repo add secrets `CLOUDFLARE_API_TOKEN` (template "Edit Cloudflare Workers", plus **D1: Edit**) and `CLOUDFLARE_ACCOUNT_ID`. The workflow tests every push and deploys `main`.

## Run locally
```bash
npm install
npm run dev          # http://localhost:8787 with a local database
npm test             # logic tests
node test/api.e2e.js # API tests (against a fresh `npm run dev`)
```

## How it works / limits
- `public/` is the site; `src/worker.js` is the API. All inventory changes run through `public/logic.js` **on the server** (the same code the browser uses for alerts), with a version check, so the server is the single source of truth.
- Passwords are PBKDF2-hashed; sessions are 30-day HttpOnly cookies; repeated wrong passwords lock an account for 15 minutes.
- The inventory is stored as one JSON document (limit ~1.8 MB – years of use for a typical group; bookings older than 2 years are dropped automatically). Export backups from Settings now and then.
- Writes need a connection (reading also needs one). Offline mode isn't supported.
- No email/SMS alerts: notifications appear in the browser while the page is open.
- Free-tier D1 and Workers have daily request limits (100k requests/day) – far beyond a scout group's use.

## Patrols & events
Bookings can be assigned to **a patrol**, **an event**, **a patrol at an event** (event patrol) or **someone else**. Pick one in the booking form – or create it right there. A new event patrol (or patrol) asks for its members the first time; after that you just pick it. Manage them under **Patrols & Events**, where each shows its members and what it currently has booked or out. Renaming a patrol/event updates its bookings; one can't be deleted while it has items booked or out.

## Mass booking
**Bookings → + Mass booking** (also on each patrol/event under Patrols & Events) books many items at once for the same people and dates: pick who it's for, the dates, then enter a quantity next to each item. Free stock for the chosen dates is shown per item. It's all-or-nothing – if any item isn't available, nothing is booked and you're told which one.

## Check out now, mass check-out, mass return
- **Check out now** – tick it on the booking or mass-booking form to book *and* hand over in one step (only for bookings starting today or earlier).
- **Mass check-out** (Bookings tab) – everything waiting to be collected, grouped by patrol/person with a tick-all per group; items starting today are pre-ticked.
- **Mass return** (Bookings tab) – everything currently out, grouped the same way. Per line: how many are coming back (fewer leaves the rest out) and how many are damaged plus what's wrong, which goes onto the maintenance list. Each item's return checklist is one click away.
- Both are all-or-nothing: if any line can't be done, nothing changes and the message names the item.

## Moving an event's return date
**Patrols & Events → event → 📅 Move return date** changes the return date of everything still booked or out for that event (the event itself and all its patrols) and the event's own end date. Extending is checked against other bookings' stock; if any item can't be held that long, nothing changes and the message names it. Items that were overdue stop being overdue once the new date is in the future.

**Booking for an event:** the dates are filled in from the event, but the return date is yours to change (earlier or later than the event ends) – it only affects that booking. **Use event dates** resets them.

## Compulsory return checklists
Each item has a **Checklist on return** setting: *Optional* or *Compulsory* (every line must be marked pass or fail before a return can be confirmed). Each line is marked **Pass** or **Fail**. Set it when adding or editing an item – a compulsory checklist needs at least one line. It applies to single returns and mass returns, and the server enforces it, not just the form. A **Fail** must be matched with how many units are affected (the form pre-fills 1); those units go to the maintenance list with a note like "Failed: No tears – flysheet ripped". **Mark all pass** speeds up the common case. Each return's results are saved with the booking and summarised in the History. Items without the setting stay optional.

## Also book (items that come with other items)
On an item's form, **Also book with this item** lists what gets added automatically whenever that item is booked, and how many per item. Examples:
- *Stove* → *Gas bottle* ×1, and *Lantern* → *Gas bottle* ×2. Booking 3 lanterns books 6 bottles. A bottle can be listed on as many items as you like, and bottles can still be booked on their own – the link only goes one way.
- *Sleeping bag* ↔ *Sleeping bag liner*: tick **both ways** so booking either one brings the other.

How it behaves:
- the booking form shows what will be added and caps the quantity at what stock allows for everything involved;
- in a mass booking, anything you don't list yourself is added automatically; if you list it with fewer than needed, you're told;
- if anything is short for the dates, nothing is booked and the message names it;
- cancelling a not-yet-collected booking cancels what it brought along (collected items stay out), and editing the quantity keeps the ratios;
- the item list shows "🔗 + Gas bottle" and the item form shows which items bring this one along.
Old-style shared bundle names are converted to two-way links automatically.
Check-out and return are still done per booking (use mass check-out / mass return to do them together).

## Email summary (overdue, short stock, coming up)
Settings → **Email summary** (admins). A daily check runs around 6–7am Sydney time and emails the people you list **only on days when there's something to report**: overdue returns, bookings never collected, shortfalls, things due back or starting soon, and maintenance. Choose every day, weekdays, or Mondays only, the "coming up" window, and your time zone. **Send a test now** emails the current summary straight away.

Mail is sent through **Google (Gmail)** if its three secrets are set, otherwise through **Resend**, otherwise it isn't sent. The summary can go to a Google Group address (see the note about group posting below).

### Sending through Google Workspace (recommended if you use Google)
Use a dedicated Workspace mailbox such as `inventory@yourgroup.org.au` as the sender. You need Workspace admin access once:
1. Open [Google Cloud Console](https://console.cloud.google.com/), sign in with a Workspace account, and create a project (e.g. "Scout inventory").
2. **APIs & Services → Library** → enable the **Gmail API**.
3. **APIs & Services → OAuth consent screen** → choose **Internal** (only possible with Workspace; it stops the refresh token expiring after 7 days) → fill in the app name and your email → on **Scopes** add `https://www.googleapis.com/auth/gmail.send`.
4. **Credentials → Create credentials → OAuth client ID** → type **Web application** → under *Authorized redirect URIs* add `https://developers.google.com/oauthplayground` → create it and copy the **client ID** and **client secret**.
5. Go to [OAuth 2.0 Playground](https://developers.google.com/oauthplayground), click the ⚙ settings icon, tick **Use your own OAuth credentials** and paste the client ID and secret. In the left list type the scope `https://www.googleapis.com/auth/gmail.send` into the box, click **Authorize APIs**, and sign in **as the sending mailbox** (`inventory@…`). Click **Exchange authorization code for tokens** and copy the **Refresh token**.
6. In Cloudflare: your worker → **Settings → Variables and Secrets** → add three secrets: `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`.
7. Optional: add a variable `DIGEST_FROM` like `Scout Inventory <inventory@yourgroup.org.au>`. It must be that mailbox or one of its aliases; leave it out to use the mailbox's own name.
8. In Settings → Email summary press **Send a test now**.

**Sending to a Google Group:** type the group address (e.g. `leaders@yourgroup.org.au`) into "Send to". In the group's settings (Google Groups → Group settings → Who can post) allow the sender: either "Anyone in the organization" or add the sending mailbox as a member of the group. Otherwise the group may bounce or hold the message.

### Sending through Resend instead
[Resend](https://resend.com) has a free tier that is plenty:
1. Create a Resend account and an **API key**.
2. In Cloudflare: your worker → **Settings → Variables and Secrets** → add a secret `RESEND_API_KEY`.
3. To email anyone other than your own Resend login you must verify a domain in Resend, then also add a variable `DIGEST_FROM`, e.g. `Scout Inventory <inventory@yourgroup.org.au>`. Without it, mail comes from Resend's test address and only reaches the account owner.

The schedule is the `[triggers]` section of `wrangler.toml` (`0 20 * * *` = 20:00 UTC daily); each deploy keeps it in place. Email addresses live in the database, are visible to admins only, and are never sent to browsers of other roles.

## Event packing list
Patrols & Events → **📋 Packing list** on an event shows everything booked or out for it (and its patrols): item, quantity, who it's for, return date, and Packed / Back tick boxes. **Print** gives a clean sheet to take to camp; **Copy as text** pastes into a message.

## If it won't start
The app now says why, instead of showing a plain sign-in: *the database is not connected* (the D1 binding in `wrangler.toml` must be named `DB`) or *no tables yet* (run `npm run deploy` / the migrations).

## QR codes and numbered units (e.g. 10 bell tents)
Tick **Track each one individually** on an item (item form). It stays one item – "Bell tent, 10 owned" – but each one is numbered **#1 … #10** with its own page and QR code.
- **Print labels:** open the item → **🏷 QR labels** → **Print** (or **Items → 🏷 QR labels** for everything). Stick each label on its tent. Items that aren't numbered get one QR code for the whole item.
- **Scan on a phone:** it opens that tent's page (you must be signed in; if not, sign in and it opens straight after). The first button is **🔧 Report a problem** – it goes on the maintenance list as "Bell tent #3" and takes just that tent out of service until it's marked fixed.
- **If it's booked:** the same page offers **Check out for <group>** for any booking of that item that's waiting (or **Add to their checkout** once they've started collecting), and **Return** if that tent is out. A booking for 3 tents is checked out on the first scan; scan the other two to record which ones they took. A tent that's broken or already out with someone else is refused.
- If it isn't booked, the page offers **+ Book it**.
- Mass returns and normal returns still work by quantity; scanning is optional extra detail.
Labels print as a grid; the QR codes are made in the browser (no internet needed) and contain only the web address and the item/number.

## Return states (e.g. gas bottles: Full / Partial / Empty)
On an item's form, **Return states** takes a comma-separated list such as `Full, Partial, Empty`. From then on, whenever that item is returned – one at a time or in a **mass return** – you must say what state each returning unit is in: boxes for each state that add up to the number coming back (e.g. 6 returned = 2 Full + 2 Partial + 2 Empty), with **All Full / All Partial / All Empty** buttons for the common case and a live "x of y assigned". A return that doesn't add up is refused and nothing is saved. The result shows on the booking, in the activity log, and under **How it came back** on the item. Items with no states listed are unaffected. A booking returned in several goes records each go.

### Tracking what's full or empty (pickup states + running tally)
For items with return states, the **condition is also recorded when they go out**, not just when they come back: single check-out, mass check-out, and "Check out now" on a booking or mass booking all show the same boxes (pre-filled as all *first state*, e.g. Full – change it if they aren't), and a check-out that doesn't add up is refused. Scanning a unit QR code to check it out asks the same.
- Each booking then shows **↗ Took: 5 Full, 1 Partial** and **↩ Came back: 1 Full, 1 Partial, 4 Empty**.
- The item (and the Items list) keeps a running tally of what's **in store**: e.g. *3 Full · 3 Partial · 4 Empty*. Taking units out removes them from the tally; returning adds them back in the state they came back in.
- Units never recorded show as **n not recorded**. **🔢 Count what's in store** on the item lets you do a quick stock-take to set the tally; it can't be more than what's actually in store.
- Items without states are unaffected. Existing items start with everything "not recorded" until you count or they go out and come back.

## Ready states and changing state

On an item with return states, **Ready to go straight back out** lists the states that can be checked out again without action (e.g. `Full, Partial`). Any other state (e.g. `Empty`) shows ⚠, can't be picked up, and raises an info alert until someone deals with it. Leave it blank and every state counts as ready.

**🔄 Change state** (leaders and admins) moves units between states without checking anything out, e.g. 4 Empty → Full after a refill. It is logged in the item history.

Bookings that bring other items along (BBQ → gas bottle) ask for the companion's condition at check-out, and a mass booking adds up what each line needs (BBQ ×2 + Lantern ×3 = 2 + 6 bottles).

## Low stock with states, and overdue reminders

- **Low stock:** for an item with states, the "warn me when fewer than this many" level counts only units that are ready to go straight out. Three Full bottles and ten Empty still triggers the alert if your minimum is four.
- **Overdue reminders:** under Settings → Email summary, "Also email when something is overdue" sends the summary recipients a note as soon as a return is late, then repeats every N days (default 2) until it's back. It runs on the daily schedule regardless of the summary's frequency and needs the same Resend setup. Reminders go to the summary addresses, not to the borrower, since borrowers are patrols or events rather than people with email addresses.

## Not enough ready for an upcoming booking

Items with states can still be booked up to the full number that exist. Within 14 days of a booking starting, if there aren't enough *ready* units in store to cover it (counting earlier bookings first), an alert says how many more are needed ("Gas bottle: 4 more ready needed for Owls"). It's a blue heads-up from two weeks out and becomes a "needs action" warning from a week out, which also puts it in the email summary. Refill or repair some and use Change state; the alert clears by itself.

The two windows (14 and 7 days by default) can be changed by admins under Settings → Ready-stock warnings.

## Standard kits

On the Items tab, **+ New kit** makes a named list of items and quantities (e.g. "Patrol camp kit": 2 tents, 1 stove, 1 gas bottle). In a **Mass booking**, pick a kit, say how many patrols or groups it's for (it defaults to the number of patrols when you book for an event) and press **Fill in**. The quantities are only suggestions: change any of them before booking. Give each kit a short "what it's for" note, e.g. a canoeing kit, a static camp core kit or a per-patrol hiking kit. Anything that isn't free for those dates is capped at what's available and you're told which items fell short. Items that bring others along (like a BBQ's gas bottle) still do. Leaders and admins can create, edit and delete kits, and deleting an item removes it from any kit.

## Shared invite links

Settings → Team has two kinds of invite. The normal link is for one person and stops working once used. **+ Create shared link** makes one link for a group, for **leaders or viewers only** (never admins). Choose how many days it lasts (1–30) and the maximum number of people (2–200). It shows "N of M used" under pending invites and can be revoked at any time. Adds migration `0002_shared_invites.sql`, applied by `npm run deploy`.

## Email addresses on accounts

Every account now has an email address. It's required when setting up the group and when joining from an invite link. Accounts made before this are asked for one the next time they open the app (the box can't be dismissed, and the server refuses changes until it's filled in). People can change theirs under Settings → Change email, and admins can set or change anyone's in the team list. Addresses are unique. Adds migration `0003_user_email.sql`, applied by `npm run deploy`.

**Overdue emails to the booker:** with "Also email when something is overdue" on, the person who made a late booking now gets their own reminder for the items they booked (as well as the summary addresses), repeating every N days until it's back.

## Who is responsible

Each booking shows **👤 Responsible: name** (the person who made it). They get the overdue reminders and are expected to make sure everything comes back. Admins, or the person currently responsible, can press **hand over** and choose another leader or admin (viewers can't be chosen); bundled items move together, and the change is logged. Event packing lists show who is responsible for the event's gear.

## Categories and printable sheets

Items already have a **Category** (the item form now suggests the ones you've used, so spelling stays consistent). On the Items tab you can filter the list by category, and **🖨 Print sheet** makes a list for the categories you tick, e.g. all the Hiking and Boating gear, grouped by category, with the quantity owned and blank columns to write in. Choose how many blank columns (1–12) and, if you like, give them headings such as the patrol names; leave them empty to fill in by hand. Use your browser's print dialog to choose paper size or landscape.

## Purchase date and value

Each item can have a **purchase date** and the **value of each one** in dollars (both optional). The item page shows "Bought 12 Mar 2024 · $349.50 each · $3,495.00 for all 10", the Items tab shows the total equipment value (and how many items have no value entered yet), and the items CSV gets Purchase date, Value each and Total value columns. They're included in backups automatically.

## Trailers and boats

Set each one up as a **numbered item** so every trailer and boat has its own page, QR code, history and problems:
1. **Items → + Add item**, e.g. "Boat trailer", quantity 8, tick **Track each one individually**.
2. **Dated requirements for each one**: type e.g. `Registration, Insurance, Roadworthy`. Each numbered unit then gets its own date for each of these.
3. Tick **Needs a named driver / skipper**. Every booking of the item must then say who is driving or skippering (it's recorded on the booking and shown on the booking card and in overdue emails). Boats that bring a trailer along with them ("also book") pass the same name to the trailer.
4. Open a unit (e.g. "Boat trailer #3") → **✎ Details & dates** to enter its registration/ID, serial number and each date. Do this for every unit; units with no date set aren't blocked.
5. Optionally add a pre-trip checklist, a service task, a purchase date and value, and "also book" links (a boat → its trailer and safety gear).

**What happens with the dates:**
- A unit whose date runs out **before a booking ends** can't be booked for it. The number "available" simply drops, so with 8 trailers and 2 expired, at most 6 can be booked. Renew it under Details & dates and it's back.
- Scanning an expired unit's QR code to check it out is refused with the reason.
- Alerts appear on the dashboard and in the email summary: a heads-up 60 days out, a warning at 30, urgent in the last 7 and when expired. Admins can change the 60 and 30 in Settings → Expiry warnings.
- Bookings already made before a date runs out are left alone, but they show up as "over-booked" if there will no longer be enough usable units.

Bookings are approved automatically as long as nothing overlaps, so there is no separate approval step.

## Calendar filters

The calendar can be filtered by category (and by item within it). The day pop-up respects the same filters.

## Documentation
Full setup and usage guides are in the [`wiki/`](wiki) folder (Home, Setup, Email setup, Usage guide, Trailers and boats, Troubleshooting). They are published to the GitHub wiki automatically whenever `wiki/` changes on `main` (one-time setup: enable **Wiki** in the repo settings and create any first page). Edit the files in `wiki/`, not in the wiki itself, as the sync overwrites it.

## Demo site and guided tour

The same code can run as a public **demo**: a pretend group that anyone can open and sign into as **admin, leader or viewer**, with no sign-up. It is a separate worker and database (`wrangler.toml` → `[env.demo]`, deployed by `npm run deploy:demo`, which the "Test & deploy" workflow runs after the main deploy). In demo mode (`DEMO=1`):
- the example data (`demoState` in `public/logic.js`) is loaded on first use and **reset every night** (cron `0 17 * * *`), and the admin can press **Reset demo** in Settings;
- it can't be broken: setup, invites, roles, removing people, passwords, emails, the group name, the email summary and import/erase are all refused, email is never sent, and the data is capped in size;
- nobody can sign in as the sample users by password (they have random ones), only through the demo buttons.

Everyone also gets a short **guided tour** (Settings → Take the tour). It starts by itself for a new group's admin and for demo visitors.

Run it locally with `npm run dev:demo` and test it with `node test/demo.e2e.js` (port 8788).

## Branches, releases and updates
- **`main` is the released version.** It is what the live site, the demo and every other group's copy run. Only tested, ready changes reach it.
- **`develop` is where work happens.** Open pull requests into `develop`; when a batch is ready, open a pull request from `develop` into `main` to release it. Tests run on both.
- **Other groups' copies update themselves** from `main` every day (`.github/workflows/auto-update.yml`, using `scripts/auto-update.sh`). A copy's own `wrangler.toml` and workflow files are never overwritten, and if an update conflicts with local changes it opens an issue instead. To turn it off, add the repository variable `AUTO_UPDATE` = `false`. Details are on the wiki's Updates page.
