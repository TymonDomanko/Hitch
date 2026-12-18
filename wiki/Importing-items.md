# Importing items

Settings → Data → **Import items from a spreadsheet** (admins only). It reads **.xlsx**, old **.xls** and **.csv** files, and walks you through four steps:

1. **File**: choose the spreadsheet.
2. **Columns**: check which column is the name, quantity, category and so on. Hitch guesses; change any it got wrong. Extra columns (brand, model, serial number...) can be added to the item's notes.
3. **Clean up**: tidy the data before anything is saved (see below), then tick the rows you want.
4. **Done**: a summary, with a link to Items.

A backup is taken automatically just before the import, so you can roll back from Settings → Automatic backups.

## What the clean-up step does

- Fixes ALL CAPS and all-lowercase names, categories and locations.
- Turns dates into proper dates (day/month/year by default, tick the box for US style) and values into plain amounts.
- Lets you rename or merge categories and locations (give two the same name to join them).
- Can combine rows with the same name into one item with a quantity.
- Flags problems on each row (no name, quantity not a number, date not understood). You can edit the name and quantity right in the table.
- Spots items that **already exist** in Hitch. Each one is skipped by default, or you can choose *Add to existing* to top up its quantity (blank category, location and value are filled in too).

Trailers and registered boats are one item each with their own registration, so import them as normal items and then set them up on the Items page.

## Asset Tiger

Export your assets from Asset Tiger to Excel or CSV and upload the file. Hitch recognises the *Asset Tag ID* column, uses *Description* as the item name, and combines assets with the same name into one item with a quantity (asset tags are kept in the notes). The column names are a best guess: if something lands in the wrong place, fix it on the Columns step.

## Scouts Australia Group Assets Checklist (Form P8)

Upload the form as it is (.xls is fine). Hitch finds the ITEM DESCRIPTION / QUANTITY / VALUE table, uses each capital-letter section heading (FLAGS, TENTS / FLYS...) as the **category**, and ignores the Sub Total and Total rows, signatures and other form text. The form's value column is often the value of the whole line, so the clean-up step has a box, ticked for this form, that divides it by the quantity to get the value of each one.

## Any other spreadsheet

If your sheet has a header row, pick the right row number and map the columns. A blank CSV template is available on the first step.
