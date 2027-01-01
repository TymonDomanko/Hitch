# Walkthrough: items, bookings and check-out

A quick tour of the day-to-day flow. Leaders and admins can do most of it (leaders can change items they added themselves, admins can change any); viewers can look but not change anything.

## 1. Add an item
**Items → + Add item.** Only the first two fields matter to start with; everything else is optional and can be added later with **Edit**.

| Field | What it's for |
|---|---|
| **Name** | How the item is tracked. Names are unique, so "Bell tent" and "Gas bottle" can't be entered twice. |
| **Code** | Your own label or asset number, if you have one. |
| **Quantity owned** | How many you have, e.g. 10 tents. |
| **Category** | Groups items for filtering, calendar views and printed sheets (Hiking, Boating, Cooking…). An item can be in more than one: put commas between, like "Camping, Safety". It suggests ones you've used so the spelling stays the same. |
| **Stored at** | Where it lives (e.g. "Shed, shelf 2"). |
| **Warn me when fewer than this many are in store** | Low-stock alert. |
| **Purchase date / Value** | Optional. Gives the Items tab a total equipment value. |
| **Notes** | Anything useful. |

### Options for particular kinds of gear
- **Track each one individually**: numbers each unit (#1 to #10) with its own page, QR code and history, e.g. tents, trailers, boats. A problem with tent #3 takes only that tent out of service.
- **Type: Trailer or Boat**: adds the rego number, VIN and rego expiry, and every booking must name a driver or skipper. An expired one can't be booked or checked out, and alerts warn you beforehand. See [Trailers and boats](Trailers-and-boats).
- **Return checklist**: one check per line (e.g. "No tears", "Pegs counted"). Set **Checklist on return** to *Compulsory* to make leaders mark every line Pass or Fail before the return can be saved. A Fail sends the affected units to the maintenance list.
- **Return states**: for things that come back in different conditions, e.g. gas bottles as `Full, Partial, Empty`. The condition is recorded when they go out and when they come back, and the item keeps a count of what is in store in each state. **Ready to go straight back out** says which states can be handed out again (e.g. `Full, Partial`).
- **Also book with this item**: things that come along automatically. A stove might bring 1 gas bottle, a lantern 2. Tick **both ways** for pairs like a sleeping bag and its liner.

Leave anything you don't need empty: items without these options behave simply.

## 2. Book an item
**Bookings → + New booking** (or **+ Book** on an item).
1. **Item and quantity.** The form shows how many are free for your dates, and won't let you book more.
2. **Who is it for?** A patrol, an event, a patrol at an event, or someone else. You can create a new patrol or event right here.
3. **Starts / Until (returned by).** If the booking is for an event, the dates fill in from the event, but you can change the return date.
4. To book the same thing every week or fortnight, set **Repeat**.
5. If the item needs a driver or skipper, name them. Companion items (like the gas bottle) show up automatically.
6. Save. It's confirmed straight away as long as nothing overlaps, since there's no approval step. You are the person **responsible**: you make sure it all comes back, and you get the overdue reminders. Press **hand over** on the booking to give it to someone else.

Only the booker or an admin can edit or cancel a booking (**✎ Edit**, **Cancel booking**).

### Booking lots at once
**Bulk ▾ → + Mass booking** books many items for the same people and dates. Enter a quantity next to each item, or pick a **standard kit** to fill the quantities in as suggestions you can change. It's all-or-nothing: if anything isn't available, nothing is booked and the message names the item.

## 3. Check out
When the group collects the gear, open the booking and press **Check out**, or:
- **Check out now** (a tick box on the booking form) books and hands over in one step.
- **📷 Scan** (Bookings tab): keep the camera open and scan each label as it goes out. **Coming back** does the same for returns.
- **Bulk ▾ → ✔ Mass check-out** (Bookings tab) lists everything waiting to be collected, grouped by patrol, with tick-all per group.
- **QR scan**: for numbered items, scan the unit's QR code on your phone. It offers "Check out for <group>" so you record which tent they actually took.

Items with return states ask what condition each unit is in as it leaves (pre-filled with the first state, e.g. Full).

## 4. Return
- **Return** on the booking, or **Bulk ▾ → ↩ Mass return** for everything out at once.
- Say how many are coming back. Fewer than were taken leaves the rest out.
- Say how many are **damaged** and what's wrong. They go on the maintenance list. **Non-functional** ones are out of service until fixed; **functional** ones need work but can still be booked.
- Work through the **checklist** if the item has one.
- For items with states, split the returned units across the states (e.g. 2 Full, 2 Partial, 2 Empty).

Anything not back by its return date shows as **overdue**, appears on the dashboard, and (if email is set up) the person responsible gets a reminder.

## 5. Follow-ups
- **Maintenance** list: fix damaged units and mark them fixed, with what it cost if you like; add recurring tasks (e.g. check pegs every 90 days).
- **🔄 Change state**: after a refill, move units from Empty to Full.
- **Calendar**: see everything by month, filtered by category or item.
- **Packing list** for an event: a printable sheet with Packed and Back tick boxes.
- **Move return date** on an event shifts all its bookings at once.

See the [Usage guide](Usage-guide) for the full list of features.
