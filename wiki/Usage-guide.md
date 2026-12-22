# Usage guide

## Items
**Items → + Add item.** Each item has a name (unique), optional code, category, quantity owned, optional low-stock minimum, purchase date and value, and notes. Useful options:
- **Track each one individually**: numbers each unit (#1…#10) with its own page and QR code. See [Trailers and boats](Trailers-and-boats).
- **Checklist on return**: optional or compulsory. Each line is marked Pass or Fail; a Fail takes the affected units to the maintenance list.
- **Return states** (e.g. `Full, Partial, Empty` for gas bottles) and **Ready to go straight back out** (e.g. `Full, Partial`). Check-out and return then record the state of every unit, and the item keeps a running tally in store. **🔄 Change state** moves units between states (e.g. after a refill) and **🔢 Count what's in store** sets the tally.
- **Also book with this item**: companions added automatically (BBQ → gas bottle ×1). Tick "both ways" for pairs like sleeping bag and liner.
- Filter the Items list by category. **🖨 Print sheet** prints the categories you tick with blank columns to write patrol names in.
- **Standard kits** (**+ New kit**): named lists of items and quantities. In a mass booking pick a kit, say how many patrols it is for and press **Fill in**; the quantities are only suggestions.
- Total equipment value shows on the Items tab; the items CSV includes purchase date and value.

## Booking
- **Bookings → + Booking** for one item, **+ Mass booking** for many at once (all-or-nothing, with free stock shown per item).
- A booking is for a **patrol, an event, an event patrol, or someone else**. Create them on the fly or under **Patrols & Events**.
- Over-booking is blocked, even if two leaders book at the same moment. Bookings are approved automatically when nothing overlaps.
- Anyone can see bookings; only the **booker or an admin** can edit or cancel one. The booker is shown as "👤 Responsible" and gets overdue reminders. Press **hand over** to give it to another leader.
- Changes close off once a booking is collected (editing a booking after the close date is locked).

## Check-out and return
- **Check out now** on a booking form books and hands over in one step.
- **Mass check-out** lists everything waiting to be collected, grouped by patrol, with tick-all. **Mass return** lists everything out: per line, how many come back, how many are damaged and why, and the state of each unit if the item has states. Each item's checklist is one click away.
- Both are all-or-nothing and name the item that stopped them.
- Returning fewer than were taken leaves the rest out.

## Events and patrols
**Patrols & Events** shows members and what each currently has booked or out. **📅 Move return date** on an event moves everything still booked or out for it (checked against other bookings). **📋 Packing list** prints or copies a sheet with Packed and Back tick boxes.

## Calendar
Month view of bookings and maintenance. Filter by **category** and by **item**; clicking a day lists that day's bookings under the same filters.

## QR codes
**🏷 QR labels** (on an item or the Items tab) prints labels. Scanning on a phone (signed in) opens that unit: report a problem, check out for a waiting booking, return, or book it. Broken or already-out units are refused.

## Maintenance
Items returned damaged, or reported with **Report a problem**, go onto the maintenance list. Each problem is either:
- **Non-functional** (the default): out of service and not bookable until marked fixed.
- **Functional**: needs maintenance but is still safe to use. It stays in stock and bookable, and shows on the maintenance list with an amber tag.

You can flip an open problem between the two with **Mark functional / Mark non-functional** (maintenance list, item page or unit page). Add **recurring tasks** (e.g. check pegs every 90 days); due dates appear on the calendar and in alerts.

## Alerts
Dashboard alerts cover: booked soon, due back, overdue, booked soon but previous borrower hasn't returned it, never collected, low stock (counting only *ready* units for items with states), not enough ready units for an upcoming booking (default 14/7 days, admin-settable), expiring registration or insurance, and maintenance due. Browser notifications are optional. The same things go into the email summary if email is [set up](Email-setup).

## Admin tasks (Settings)
- **Team**: invite links, shared links, roles, passwords, emails, remove people.
- **Email summary** and overdue reminders; **Ready-stock warnings**; **Expiry warnings** (default 60 and 30 days).
- **Backup / restore** JSON and CSV export; the **activity log** records who did what.
- Everyone can change their own email under Settings → Change email (required on every account).

## What each role sees
- **Admins** get the full Dashboard: everything that needs action across the group, in groups of five with "Show all".
- **Leaders** get a **Home** page with just their own bookings and anything wrong with them. Maintenance is hidden.
- **Viewers** get a read-only Home listing what is booked in the next two weeks.

On a phone the menu sits along the bottom of the screen, and the calendar shows coloured bars (tap a day for details).

## Reports (admins)
**Reports** shows how much each item was used over the last 30 days to 12 months: bookings, how much of the stock was out, how often it came back late, problems, and a list of things that were never booked. **Download CSV** opens it in a spreadsheet.

## Undo
After cancelling a booking or deleting an item a short **Undo** button appears at the bottom of the screen. A cancelled booking can't be restored if someone else has since booked the same gear. A restored item gets its booking history back, but not its kit lines or "also book" links.

## Unit history
Open any numbered unit (a tent, trailer or boat) to see its **History**: every booking, problem and fix, and changes to its Rego number, VIN and dates.

## First-time tour
Every new user gets a short tour on their first visit, showing only what their role can do. Retake it from Settings.

## Calendar
Each booking is one bar that runs across all of its days (and carries on into the next week), named like **Scout hike - Booked**, **Scout hike - Checked out** or **Scout hike - Returned**. Everything booked for the same name and dates is one bar. Tap the bar to see the items in it, or tap a day to see everything on that day. **Add to my calendar** creates a [calendar feed](Calendar-feed) for your own phone calendar, pre-set to the category you are viewing.

## Archive and automatic backups

- **Archive:** returned or cancelled bookings older than 2 years, and activity-log entries beyond the newest 500, are never deleted. They move to the **Archive** tab on the Bookings page (Old bookings / Old activity), which you can search.
- **Automatic backups (admins):** Settings → *Automatic backups*. A copy of all items, bookings and settings is saved every night; the last 30 are kept, plus the first copy of each month for a year (12 kept). You can **Back up now**, **Download** any copy, or **Restore** one (the current data is saved first as a "Before a restore" copy). People's accounts are not part of a backup.
