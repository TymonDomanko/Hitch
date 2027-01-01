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
- Lets you rename or merge categories and locations (give two the same name to join them). A comma in a category puts the item in more than one.
- Can combine rows with the same name into one item with a quantity.
- Flags problems on each row (no name, quantity not a number, date not understood). You can edit the name and quantity right in the table.
- Spots items that **already exist** in Hitch. Each one is skipped by default, or you can choose *Add to existing* to top up its quantity (blank category, location and value are filled in too).

Trailers and registered boats are one item each with their own registration, so import them as normal items and then set them up on the Items page.

## Asset Tiger

Export your assets from Asset Tiger to Excel or CSV (the **Assets** list, all columns) and upload the file. Hitch recognises the *Asset Tag ID* column and uses *Description* as the item name. The export has one row per asset, so assets with the same description are **bundled into one item**, and (the default) **each asset is tracked individually** inside it:

- The item becomes "track each one individually", numbered #1, #2, #3...
- Each number keeps its **Asset Tag ID** as its label. Its **serial number** and **status** come across too.
- The unit's QR label is made from the asset ID, so the labels stay right even if the numbering changes. If your gear already has Asset Tiger barcodes or tags, search the Items page for the ID (or scan it into the search box with a barcode scanner and press Enter) to open that exact one.
- Asset IDs must be different from each other, across everything in Hitch. A repeated ID is flagged before you import, and an ID already used by another item stops that import.
- On the Items page, **Sort: ID** lists everything by asset ID, lowest to highest (A-2 before A-10). Consecutive IDs on the same item are bundled into one line ("Dome tent A-0001 – A-0006, 6 items"), so an item whose IDs have gaps appears on more than one line. Tick **One line per ID** to list every ID separately. Items without IDs follow at the end. **Sort: Name** is the normal list.
- Untick **Track each one individually** to import plain quantities instead (asset tags are then listed in the item's notes).

The column names are a best guess: if something lands in the wrong place, fix it on the Columns step. Brand, model and vendor go into the item's notes (from the first asset in each bundle).

## Scouts Australia Group Assets Checklist (Form P8)

Upload the form as it is (.xls is fine). Hitch finds the ITEM DESCRIPTION / QUANTITY / VALUE table, uses each capital-letter section heading (FLAGS, TENTS / FLYS...) as the **category**, and ignores the Sub Total and Total rows, signatures and other form text. The form's value column is often the value of the whole line, so the clean-up step has a box, ticked for this form, that divides it by the quantity to get the value of each one.

## Any other spreadsheet

If your sheet has a header row, pick the right row number and map the columns. A blank CSV template is available on the first step.
