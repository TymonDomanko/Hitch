# Other calendars

Show a calendar you keep somewhere else, such as hall bookings, on Hitch's **Calendar** page next to the gear bookings. Hitch only reads it: you keep editing it where it is now, and it doesn't affect gear bookings.

(To go the other way and see Hitch's bookings in Google, Apple or Outlook, see [Calendar feed](Calendar-feed).)

## Add one (admins)
1. Get the calendar's **iCal link** (see below).
2. **Settings → Other calendars → + Add a calendar**.
3. Give it a name, paste the link, and choose a colour and who can see it: leaders and admins, or everyone including viewers.
4. Press **Save**. Hitch reads the calendar straight away and tells you how many events it found.

You can add up to 8.

## Finding the iCal link
- **Google Calendar** (on a computer): the calendar's ⋮ → **Settings and sharing → Integrate calendar → Secret address in iCal format**. It ends in `.ics`. The "Public address" only works if the calendar is public. On some Google Workspace accounts an administrator has to allow secret addresses first.
- **Outlook:** **Settings → Calendar → Shared calendars → Publish a calendar**, then copy the **ICS** link (not the HTML one).
- **Apple iCloud:** share the calendar as a **Public Calendar** and copy the link (`webcal://…` is fine).
- **Hall booking software:** look for "iCal", "ICS", "subscribe" or "export to calendar".

## What you see
- Each event is a bar with a dashed outline in the calendar's colour, with its start time. Tap a day for the finish time and place.
- Press the calendar's name above the month to hide or show it. That's remembered on your device only.
- Times are shown in the group's time zone. Repeating events, and dates that were moved or cancelled, are followed.
- Events from about 3 months back to 13 months ahead are shown, up to 1,000 for each calendar.
- Hitch checks for changes at most every 15 minutes, when someone opens the Calendar page. Some services take longer to update their own link: Outlook and Google can take hours.

## Privacy
- **Titles, times and places are shown** to whoever you chose. If titles include hirers' names or phone numbers, keep it to leaders and admins.
- Descriptions, guest lists and attachments are never read into Hitch. Events marked private show as "Private event".
- A secret iCal link lets anyone who has it read the whole calendar, so Hitch keeps it on the server and doesn't show it again, even to admins. If it gets out, reset it in Google or Outlook, then paste the new one with **Edit**.
- Calendar links aren't included in backups.

## If it isn't working
- **"That link isn't an iCal calendar"** or **"opens the calendar's web page":** it's the page link, not the `.ics` one.
- **"The calendar refused the link":** it isn't shared, or the link was reset. Copy it again.
- **"Could not update this calendar":** the other site didn't answer. Hitch keeps showing the last copy and tries again.
