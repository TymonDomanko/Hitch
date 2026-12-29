# Troubleshooting

- **"Database is not connected":** the D1 binding in `wrangler.toml` must be named `DB`.
- **"No tables yet":** run `npm run deploy` (or merge to `main`) so migrations are applied.
- **Someone can't create an account:** check they used a link that hasn't expired or reached its limit (Settings → Team shows "N of M used"), and that they entered an email address. Creating a fresh link usually fixes it.
- **A person is asked to add their email:** accounts made before email became mandatory must add one before they can continue.
- **No emails arrive:** check **Settings → Email summary**; press **Send a test now** and read the message. Confirm the Google secrets (all three) or `RESEND_API_KEY` are set in Cloudflare. For a Google Group, check who may post.
- **Google emails stop after 7 days:** the OAuth consent screen was External; set it to Internal and create a new refresh token.
- **Phones show an old version:** close and reopen the app; the service worker updates on the next load.
- **"A newer version of Hitch is available", or new features are missing:** your copy isn't updating itself. See [Updates](Updates).
- **Deploy skipped:** the GitHub secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are missing.
- **Tests fail locally:** `node test/api.e2e.js` needs a freshly reset local database each run (see [Setup](Setup#running-locally)).
- **No Scan button:** an admin can switch it on under Settings → Camera scanning.
- **"The camera is blocked":** allow the camera for the site in the browser's settings, then open Scan again.
