# Using your own web address

By default your site lives at an address like `https://scout-inventory.<your-name>.workers.dev`. You can put it on your own address instead, such as `inventory.yourgroup.org.au`. It's optional: the default address works fine and costs nothing.

**Decide this before you print QR labels.** Each QR code contains the site's web address. If you change address later, labels printed with the old one keep opening the old `workers.dev` address (it keeps working unless you switch it off), so they still work, but it's tidier to choose first.

## What you need
- A domain name you own (from any registrar).
- A free Cloudflare account (the one your site is already in).
- The domain added to Cloudflare (step 1). Cloudflare only attaches a custom domain to a site if Cloudflare looks after that domain's DNS.

## 1. Put your domain on Cloudflare (skip if it's already there)
1. In the Cloudflare dashboard choose **Add a domain**, enter your domain (e.g. `yourgroup.org.au`) and pick the **Free** plan.
2. Cloudflare scans your existing DNS records and shows them. **Check this list carefully** against what you have now, especially `MX`, `SPF`/`TXT` and `DKIM` records. If your group uses Google Workspace for email, those records must be copied across exactly or your email will stop working.
3. Cloudflare gives you two nameservers. Log in to where you bought the domain and replace the existing nameservers with those two.
4. Wait for Cloudflare to say the domain is **Active**. This is usually minutes, sometimes up to a day.

Only the nameservers move. You still renew the domain at your registrar.

## 2. Attach the domain to your site
1. In Cloudflare go to **Workers & Pages**, open your site's Worker (`scout-inventory`), then **Settings → Domains & Routes → Add → Custom domain**.
2. Type the address you want, e.g. `inventory.yourgroup.org.au`. A subdomain like this is the best choice, because it leaves your main address free for a website.
3. Confirm. Cloudflare creates the DNS record and the HTTPS certificate itself. After a minute or two the address opens your site.

## 3. Keep it across updates (recommended)
Add the address to `wrangler.toml` in your repo so a redeploy can never drop it:

```toml
routes = [
  { pattern = "inventory.yourgroup.org.au", custom_domain = true }
]
```
Automatic updates never overwrite your `wrangler.toml`, so this survives them.

## After switching
- **Everyone signs in again** on the new address (a browser's login doesn't carry across web addresses).
- **Share the new address** and update any bookmarks or home-screen icons. Phones that installed the app should re-add it from the new address.
- **Invite links** are made from the address you're using when you create them, so create new ones from the new address.
- **The old `workers.dev` address** keeps working unless you turn it off (Settings → Domains & Routes → the `workers.dev` entry). Leave it on if you've printed QR labels.

## Troubleshooting
- *"This site can't be reached" or a certificate warning:* give it a few more minutes; the certificate is issued automatically.
- *The domain isn't offered when adding it:* it isn't Active on Cloudflare yet (step 1).
- *Email stopped working after moving the nameservers:* the old `MX`/`TXT` records weren't copied. Add them back in Cloudflare's **DNS → Records**, with the proxy turned **off** (grey cloud) for `MX` records.
