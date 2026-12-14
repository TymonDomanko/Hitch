# Email setup

Email is optional. Until it is set up, nothing is sent and the in-app alerts still work. The tool sends the **email summary** (only on days with something to report) and **overdue reminders** (to the summary addresses and to the person who made the booking).

Provider order: **Google (Gmail)** if its three secrets are set, otherwise **Resend** if `RESEND_API_KEY` is set, otherwise nothing is sent.

Turn it on under **Settings → Email summary** (admins): choose recipients, frequency, the "coming up" window and time zone. **Send a test now** sends immediately.

## Option A: Google Workspace (recommended)
Use a dedicated mailbox such as `inventory@yourgroup.org.au`. You need Workspace admin access once.
1. In [Google Cloud Console](https://console.cloud.google.com/) create a project (e.g. "Scout inventory").
2. **APIs & Services → Library**: enable the **Gmail API**.
3. **OAuth consent screen**: choose **Internal** (stops the refresh token expiring after 7 days), fill in app name and email, and add the scope `https://www.googleapis.com/auth/gmail.send`.
4. **Credentials → Create credentials → OAuth client ID**, type **Web application**, with authorised redirect URI `https://developers.google.com/oauthplayground`. Copy the client ID and secret.
5. In the [OAuth Playground](https://developers.google.com/oauthplayground): ⚙ → tick **Use your own OAuth credentials** and paste the ID and secret. Enter the scope `https://www.googleapis.com/auth/gmail.send`, **Authorize APIs**, sign in **as the sending mailbox**, then **Exchange authorization code for tokens** and copy the **Refresh token**.
6. In Cloudflare: your worker → **Settings → Variables and Secrets**, add secrets `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`.
7. Optional variable `DIGEST_FROM`, e.g. `Scout Inventory <inventory@yourgroup.org.au>` (must be that mailbox or an alias).
8. Press **Send a test now**.

**Sending to a Google Group:** put the group address in "Send to", and in Groups settings (Who can post) allow the sender: either "Anyone in the organization" or add the sending mailbox as a member.

## Option B: Resend
1. Create a [Resend](https://resend.com) account and an API key.
2. Add a Cloudflare secret `RESEND_API_KEY`.
3. To email anyone other than your own Resend login, verify a domain in Resend and set `DIGEST_FROM`.

## Notes
- Secrets are added in the Cloudflare dashboard, never in the repo.
- If a secret is wrong, the test button shows the error from the provider.
- Email addresses are visible to admins only.
