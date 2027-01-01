# GeoOutreach

GeoOutreach is a Next.js App Router dashboard for private-firm GIS lead discovery, mini spatial audits, human-reviewed cold-email drafting, and rate-limited SMTP sending.

## 1. Install

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`.

## 2. Supabase setup

1. Create a Supabase project.
2. Open the SQL editor.
3. Run `supabase/schema.sql`.
4. Copy the project URL and service-role key into `.env.local`.
5. Keep the service-role key server-side only. Never expose it with a `NEXT_PUBLIC_*` prefix.

The API routes use the Supabase service role and do not require public RLS policies.

## 3. External services

- Google Places API (New): enable Places and set `GOOGLE_PLACES_API_KEY`.
- OpenStreetMap discovery: optional `OVERPASS_URL` defaults to `https://overpass-api.de/api/interpreter`; set `OSM_USER_AGENT` to a descriptive product/contact string.
- Gemini: set `GEMINI_API_KEY`.
- Portfolio: set `PORTFOLIO_URL` or save the Portfolio URL in Settings.
- Custom SMTP: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, and `SMTP_PASS`.
- Dashboard Basic Auth: set `BASIC_AUTH_USERNAME` and `BASIC_AUTH_PASSWORD`.
- Cron protection: set a random `CRON_SECRET`.

The app builds without credentials. Discovery, audits, settings persistence, and sending return explicit configuration errors until services are configured.

## 4. Lead workflow

1. Discover firms with Google Places or import CSV/JSON.
2. Open a lead and run the mini GIS audit.
3. Review and edit the recipient, subject, body, and notes.
4. Save Draft, Skip, or approve with **Approve & Queue**.
5. The hourly cron sends only manually queued leads under the configured interval and daily limit.

CSV headers may include `company_name`, `website`, `country`, `city`, `email`, `latitude`, and `longitude`. JSON must be an array with the same field names.

## 5. Vercel deployment

1. Import the repository in Vercel.
2. Add the variables from `.env.example`.
3. Deploy.
4. Use GitHub Actions rather than Vercel Cron for the hourly queue sender.
5. Configure the `CRON_SECRET` value in Vercel and GitHub.

The sender always caps the daily limit at 20. Vercel Cron has been removed so Hobby deployments are not subject to paid/hourly cron limits.

## 6. Zoho two-way email threading

Configure Gmail SMTP with `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER`, `SMTP_PASS` containing a Gmail App Password, and optional `SMTP_FROM`. Set Zoho Mail Outgoing Webhook delivery to:

```text
https://your-domain.com/api/webhooks/zoho
```

The webhook route is public and intentionally exempt from dashboard Basic Auth. It accepts JSON with fields such as `fromAddress`, `from_email`, `subject`, `body`, `text`, `htmlBody`, `messageId`, and `in_reply_to`. Matching replies update the matching lead to `Replied`.

## 7. GitHub Actions hourly sender

Add these repository secrets under **GitHub → Settings → Secrets and variables → Actions**:

- `GEOOUTREACH_URL`: the deployed site URL, for example `https://geooutreach.vercel.app`
- `CRON_SECRET`: the exact same secret configured in the Vercel environment variables

The **GeoOutreach Hourly Queue Sender** workflow runs at minute `17` of every hour in UTC and calls `POST /api/queue/send-next` with `Authorization: Bearer <CRON_SECRET>`.

To test manually, open **Actions**, select **GeoOutreach Hourly Queue Sender**, click **Run workflow**, and choose the repository branch. The workflow prints the HTTP status and response body and fails if the endpoint returns a non-2xx status.

## 8. Automated discovery playbook

The `GeoOutreach Automated Discovery` workflow runs every 12 hours at minute 43 and calls `/api/discover/run-batch?limit=3`. It processes three bounded presets per run to avoid external API and server timeouts. Configure presets with `DISCOVERY_NICHES` and `DISCOVERY_CITIES`; comma-separated values are rotated automatically. Set the sender portfolio in Settings or `PORTFOLIO_URL`; the built-in playbook defaults to `https://favour-portfolio-psi.vercel.app/`.

## 9. Follow-up workflow

After an initial email is sent, GeoOutreach schedules a follow-up using `Default follow-up days` in Settings. When the date arrives, Gemini generates a first follow-up from the original email/thread. The lead moves to Pending Review, and no follow-up is sent until you click **Approve Follow-up**. You can also generate or edit it manually in the lead review drawer. Replied leads are excluded.

## 10. Gmail reply notifications

Gmail replies can be imported only for threads that GeoOutreach sent. Configure Google OAuth and Pub/Sub using:

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_REFRESH_TOKEN`
- `GOOGLE_PUBSUB_TOPIC`
- `GOOGLE_PUBSUB_AUDIENCE`

The incoming webhook must match Gmail `In-Reply-To` or `References` headers against `message_id` values stored in `email_messages`. Unmatched Gmail messages are ignored.

Setup steps:

1. Enable Gmail API and Pub/Sub in the Google Cloud project.
2. Create Pub/Sub topic `projects/YOUR_PROJECT/topics/gmail-outreach`.
3. Grant Gmail publish access to `gmail-api-push@system.gserviceaccount.com`.
4. Add a Pub/Sub push subscription to `https://YOUR_DEPLOYMENT/api/webhooks/gmail`.
5. Set `GOOGLE_PUBSUB_AUDIENCE` to that exact webhook URL.
6. Run `POST /api/gmail/watch` with `Authorization: Bearer CRON_SECRET` to register Gmail history watching.
7. The `GeoOutreach Gmail Watch Renewal` GitHub workflow renews the watch daily.
