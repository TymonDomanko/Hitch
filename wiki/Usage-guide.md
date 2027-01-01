# Usage guide

## Items
**Items → + Add item.** Each item has a name (unique), optional code, one or more categories (commas between), quantity owned, optional low-stock minimum, purchase date and value, and notes. Useful options:
- **Track each one individually**: numbers each unit (#1…#10) with its own page and QR code. See [Trailers and boats](Trailers-and-boats).
- **Checklist on return**: optional or compulsory. Each line is marked Pass or Fail; a Fail takes the affected units to the maintenance list.
- **Return states** (e.g. `Full, Partial, Empty` for gas bottles) and **Ready to go straight back out** (e.g. `Full, Partial`). Check-out and return then record the state of every unit, and the item keeps a running tally in store. **🔄 Change state** moves units between states (e.g. after a refill) and **🔢 Count what's in store** sets the tally.
- **Also book with this item**: companions added automatically (BBQ → gas bottle ×1). Tick "both ways" for pairs like sleeping bag and liner.
- Filter the Items list by category. **🖨 Print sheet** prints the categories you tick with blank columns to write patrol names in.
- **Standard kits** (**+ New kit**): named lists of items and quantities. In a mass booking pick a kit, say how many patrols it is for and press **Fill in**; the quantities are only suggestions.
- Total equipment value shows on the Items tab; the items CSV includes purchase date and value.

## Booking
- **Bookings → + New booking** for one item, **Bulk ▾ → + Mass booking** for many at once (all-or-nothing, with free stock shown per item).
- A booking is for a **patrol, an event, an event patrol, or someone else**. Create them on the fly or under **Patrols & Events**.
- Over-booking is blocked, even if two leaders book at the same moment. Bookings are approved automatically when nothing overlaps.
- Anyone can see bookings; only the **booker or an admin** can edit or cancel one. The booker is shown as "👤 Responsible" and gets overdue reminders. Press **hand over** to give it to another leader.
- Once a booking is collected, only its return date, purpose and driver can change.

### Repeat bookings
On a new booking (or mass booking) set **Repeat** to every week, 2 weeks or 4 weeks, and the date the last one may start (up to a year ahead). Every date is checked and booked at once.
- If some dates aren't free you're told which, and nothing is booked. Tick **Skip dates that aren't free** to book the rest. Stocktake dates count as not free.
- With **Check out now**, only the first one is handed over.
- The Bookings list shows only the next date of a repeat; **show** lists them all.
- **Edit** changes one date only. **Cancel** asks whether to cancel just that date, or that one and all the later ones.
- Repeats are for patrols and people. An event has its own dates.

## Check-out and return
- **📷 Scan** (Bookings tab): keep the camera open and scan label after label, see [Scanning](#scanning-lots-of-gear).
- **Check out now** on a booking form books and hands over in one step.
- **Bulk ▾ → Mass check-out** lists everything waiting to be collected, grouped by patrol, with tick-all. **Bulk ▾ → Mass return** lists everything out: per line, how many come back, how many are damaged and why, and the state of each unit if the item has states. Each item's checklist is one click away.
- Both are all-or-nothing and name the item that stopped them.
- Returning fewer than were taken leaves the rest out.

## Events and patrols
**Patrols & Events** shows members and what each currently has booked or out. **📅 Move return date** on an event moves everything still booked or out for it (checked against other bookings). **📋 Packing list** prints or copies a sheet with Packed and Back tick boxes.

## Calendar
Each booking is one bar that runs across all of its days (and carries on into the next week), named like **Scout hike - Booked**, **Scout hike - Checked out** or **Scout hike - Returned**. Everything booked for the same name and dates is one bar. Recurring maintenance and stocktakes show too. Filter by **category** and by **item**. Tap the bar to see the items in it, or tap a day to see everything on that day. **Add to my calendar** creates a [calendar feed](Calendar-feed) for your own phone calendar, pre-set to the category you are viewing.

An admin can also show other calendars here, such as the hall bookings ([Other calendars](Other-calendars)). They have dashed outlines, and pressing a calendar's name above the month hides or shows it.

## QR codes
**🏷 QR labels** (on an item or the Items tab) prints labels. Scanning on a phone (signed in) opens that unit: report a problem, check out for a waiting booking, return, or book it. Broken or already-out units are refused.

## Scanning lots of gear
**Bookings → 📷 Scan** keeps the camera open so you can scan one label after another. It reads Hitch QR labels and ordinary barcodes that hold an asset ID (e.g. Asset Tiger tags). You can also type an ID, or use a USB or Bluetooth barcode scanner.
- **Going out:** choose who is taking the gear, then scan. It lists what's still to scan, and refuses gear that isn't on their booking, is broken, or is already out.
- **Coming back:** just scan. Hitch works out who had it. If it can't be sure, it asks.
- **Look up:** scan one label to open that item's page, without leaving Hitch for the phone's camera app. **Items → 📷 Scan** goes straight there, and viewers can use it too.
- **Continue** opens the usual check-out or return screen with everything filled in, so conditions, checklists and damage are still asked. Nothing is saved until you confirm there.
- Items that aren't numbered have one label for all of them: scan it once and set the quantity on the next screen.
- If you scan fewer tents than were booked, the whole booking still goes out. Scan the others later to record which they were.

Admins choose who sees the Scan buttons under **Settings → Camera scanning**: everyone (the default), admins only, or off. When it's off, QR labels still open from the phone's own camera app and barcode scanners still work.

The first time, the phone asks to allow the camera. If it was refused, allow it in the browser's settings for the site.

## Stocktake
**Items → 📋 Stocktake** (admins only). Pick a date (or a few days). From then on **nobody can make a new booking that overlaps it**, stretch one over it, or move an event's return date over it, so as much gear as possible is on the shelf. Bookings made earlier stay, and are listed so you can ask people to move them. Everyone sees the dates on the calendar, and is told why they can't book over them.

Counting opens on the day. Several admins can count at the same time, each on their own phone:
- For ordinary gear type how many are there, or press **✔ All 8** if it's right. For numbered gear tap each number you see. **None here** records that none were found.
- **📷 Scan** counts by camera. Pick the location you're standing in first, and anything that belongs somewhere else is noted.
- Gear that's out on a booking isn't counted as missing. If you find something that's still marked as out, it's flagged so you can return it.
- If the signal drops, counts wait on the phone and are sent when it's back. Keep Hitch open until then.

**Finish** lists what was different. Tick what Hitch should correct: ordinary gear gets the quantity you counted, and numbered gear that wasn't found goes out of service as "Missing at stocktake". Anything not counted is left alone. Finishing opens the dates for booking again. The last ten results are kept and can be downloaded as CSV.

## Maintenance
Items returned damaged, or reported with **Report a problem**, go onto the maintenance list. Each problem is either:
- **Non-functional** (the default): out of service and not bookable until marked fixed.
- **Functional**: needs maintenance but is still safe to use. It stays in stock and bookable, and shows on the maintenance list with an amber tag.

Any leader can report a problem. Fixing, costs and regular tasks are for admins and leaders in a team with Maintenance.

You can flip an open problem between the two with **Mark functional / Mark non-functional** (maintenance list, item page or unit page).

**Fixed** asks what was done and what it cost (both optional). The item page lists its repairs and what they have cost so far; **+ Cost** or **✎** adds or corrects a cost later, for example when the invoice arrives.

Add **recurring tasks** (e.g. check pegs every 90 days); due dates appear on the calendar and in alerts.

## Alerts
Dashboard alerts cover: booked soon, due back, overdue, booked soon but previous borrower hasn't returned it, never collected, low stock (counting only *ready* units for items with states), not enough ready units for an upcoming booking (default 14/7 days, admin-settable), expiring registration or insurance, and maintenance due. Browser notifications are optional. The same things go into the email summary if email is [set up](Email-setup).

## Admin tasks (Settings)
- **Team**: invite links, shared links, roles, passwords, emails, remove people.
- **Email summary** and overdue reminders; **Ready-stock warnings**; **Expiry warnings** (default 60 and 30 days); **Camera scanning** (who can use it).
- **Teams**: put leaders together so they see each other's bookings.
- **Categories**: merge or rename them on every item at once.
- **Backup / restore** (JSON); the **activity log** records who did what.
- Everyone can change their own email under Settings → Change email (required on every account).

## What each role sees
- **Admins** get the full Dashboard: everything that needs action across the group, in groups of five with "Show all".
- **Leaders** get a **Home** page with just their own bookings and anything wrong with them. Maintenance is hidden unless they're in a **team** that has it (Settings → Teams). People in the same team also see each other's bookings here.
- **Viewers** get a read-only Home listing what is booked in the next two weeks.

| | Viewer | Leader | Admin |
|---|---|---|---|
| See items, bookings and the calendar | ✔ | ✔ | ✔ |
| Book, check out, return | | ✔ | ✔ |
| Change or cancel a booking | | their own | ✔ |
| Report a problem, change states, count states | | ✔ | ✔ |
| Add items | | ✔ | ✔ |
| Add a [photo](Photos) to something that has none | | ✔ | ✔ |
| Change or remove an item's photo | | on items they added | ✔ |
| Change an item or its unit details | | ones they added | ✔ |
| Delete items, **Update regos** for everything | | | ✔ |
| Create and edit kits | | ✔ | ✔ |
| Delete kits | | | ✔ |
| Patrols and events | | ✔ | ✔ |
| Mark fixed, functional / non-functional, repair costs, regular tasks | | in a team with Maintenance | ✔ |
| Activity log, archive, item values, patrol members | | ✔ | ✔ |
| Import, export backup, reports, stocktake, team, settings | | | ✔ |

Items added before December 2026, or imported from a spreadsheet, don't belong to a leader, so only admins can change those.

To let a leader look after repairs, put them in a team with **Maintenance** ticked (Settings → Teams).

On a phone the menu sits along the bottom of the screen, and the calendar shows coloured bars (tap a day for details).

## Reports (admins)
**Reports** shows how much each item was used over the last 30 days to 12 months: bookings, how much of the stock was out, how often it came back late, problems, and a list of things that were never booked. **Repairs** shows what each item has cost to repair, and flags anything that has cost more than it's worth (this needs a value on the item). **Download CSV** opens it in a spreadsheet.

## Undo
After cancelling a booking or deleting an item a short **Undo** button appears at the bottom of the screen. A cancelled booking can't be restored if someone else has since booked the same gear. A restored item gets its booking history back, but not its kit lines or "also book" links.

## Unit history
Open any numbered unit (a tent, trailer or boat) to see its **History**: every booking, problem and fix, and changes to its Rego number, VIN and dates.

## First-time tour
Every new user gets a short tour on their first visit, showing only what their role can do. Retake it from Settings.

## Archive and automatic backups

- **Archive:** returned or cancelled bookings older than 2 years, and activity-log entries beyond the newest 500, are never deleted. They move to the **Archive** tab on the Bookings page (Old bookings / Old activity), which you can search.
- **Automatic backups (admins):** Settings → *Automatic backups*. A copy of all items, bookings and settings is saved every night; the last 30 are kept, plus the first copy of each month for a year (12 kept). You can **Back up now**, **Download** any copy, or **Restore** one (the current data is saved first as a "Before a restore" copy). People's accounts are not part of a backup.
