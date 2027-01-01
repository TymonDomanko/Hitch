# Hitch

**Hitch: gear management for scout groups.**

A shared inventory, booking and maintenance tracker for a scout group. It runs on Cloudflare's free tier (one Worker plus one D1 database), so there is no server to look after and the running cost is $0.

[![Try the demo](https://raw.githubusercontent.com/TymonDomanko/hitch/main/docs/try-demo.svg)](https://hitch-demo.tdomanko.workers.dev)

A pretend group you can sign into as admin, leader or viewer. It resets every night.

## Pages
- **[Getting started](Getting-started)**: new group? Start here (one button, no terminal).
- **[Setup](Setup)**: deploying the tool, first login, GitHub auto-deploy, running it locally.
- **[Email setup](Email-setup)**: sending the email summary and overdue reminders through Google Workspace or Resend.
- **[Walkthrough](Walkthrough)**: adding items, booking, checking out and returning, step by step.
- **[Usage guide](Usage-guide)**: day-to-day use for leaders, admins and viewers.
- **[Feature reference](Feature-reference)**: detailed notes on each feature.
- **[Trailers and boats](Trailers-and-boats)**: numbered units, registration and insurance dates, drivers and skippers.
- **[Importing items](Importing-items)**: bring in a list from Asset Tiger, the Scouts assets checklist, Excel or CSV.
- **[Calendar feed](Calendar-feed)**: see bookings in Google, Apple or Outlook calendar.
- **[Photos](Photos)**: pictures of items, numbered items and problems.
- **[Other calendars](Other-calendars)**: show a calendar you keep elsewhere, such as hall bookings, in Hitch.
- **[Custom domain](Custom-domain)**: use your own web address instead of `workers.dev`.
- **[Updates](Updates)**: how your copy stays up to date, and how to turn it off.
- **[Troubleshooting](Troubleshooting)**

## Roles at a glance
| Role | Can do |
|---|---|
| Admin | Everything, plus team, settings, email and backups |
| Leader | Bookings, check-out and return, adding items, kits; maintenance if their team has it |
| Viewer | Read only (parents, young leaders) |

The full list is in the [Usage guide](Usage-guide#what-each-role-sees).
