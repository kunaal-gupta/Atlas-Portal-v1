# Atlas Agent Portal

Atlas is an internal agent portal built as two independently managed applications:

```text
.
├── backend/                 # Django REST API and administration site
│   ├── apps/content/        # Portal domain models, API, admin, and tests
│   ├── config/              # Project-wide Django configuration
│   ├── manage.py
│   └── requirements.txt
├── frontend/                # React and Vite client
│   ├── src/pages/           # Route-level pages grouped by business area
│   ├── src/components/      # Layout and reusable interface components
│   ├── src/api/             # Typed backend API clients
│   ├── src/App.tsx          # Main application shell and page composition
│   ├── src/main.tsx         # Browser entry point
│   └── package.json
└── README.md
```

Keeping runtime code inside `frontend/` and `backend/` makes ownership, tooling, and deployment boundaries explicit. Generated dependencies and build outputs are not committed.

## Prerequisites

- Node.js 18 or newer
- Python 3.11 or newer

## Backend setup

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python manage.py migrate
python manage.py createsuperuser
python manage.py runserver
```

The administration site is available at `http://localhost:8000/admin/` and the browsable API at `http://localhost:8000/api/`.

## Frontend setup

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```

The client runs at `http://localhost:3000/`. During development, Vite proxies `/api`, `/admin`, and `/media` requests to Django on port 8000.

## Verification

Run each application's checks from its own directory:

```bash
cd frontend && npm run build
cd backend && python manage.py test
```

## Configuration

The backend reads the following environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `DJANGO_SECRET_KEY` | Development-only key | Cryptographic signing key |
| `DJANGO_DEBUG` | `true` | Enables Django debug mode |
| `DJANGO_ALLOWED_HOSTS` | `localhost,127.0.0.1` | Comma-separated allowed hosts |
| `DJANGO_TIME_ZONE` | `UTC` | Application time zone |
| `MICROSOFT_TENANT_ID` | — | Microsoft Entra tenant (directory) ID |
| `MICROSOFT_CLIENT_ID` | — | Client ID for the Atlas calendar app registration |
| `MICROSOFT_CLIENT_SECRET` | — | Server-only client secret for the app registration |
| `OUTLOOK_CALENDAR_MAILBOX` | `technology@mozaicrealty.ca` | Microsoft 365 mailbox whose default calendar is shown |
| `DEFAULT_FROM_EMAIL` | `Atlas Portal <no-reply@localhost>` | Sender shown on one-time-code emails |
| `EMAIL_BACKEND` | Django console backend | Django email backend (use SMTP in production) |
| `EMAIL_HOST` / `EMAIL_PORT` | `localhost` / `25` | SMTP server used by the SMTP backend |
| `EMAIL_HOST_USER` / `EMAIL_HOST_PASSWORD` | — | SMTP credentials |
| `EMAIL_USE_TLS` | `false` | Enables SMTP STARTTLS when set to `true` |

### Passwordless portal access

Atlas requires an approved email address and a six-digit, single-use login code.
Codes expire after 10 minutes, are stored only as password hashes, allow no more
than five attempts, and are rate-limited to one code per user per minute.

To send login emails through Microsoft Graph, set these values in the Atlas backend deployment environment:

```dotenv
ATLAS_OTP_EMAIL_PROVIDER=graph
ATLAS_OTP_GRAPH_TENANT_ID=<mail app directory tenant ID>
ATLAS_OTP_GRAPH_CLIENT_ID=<mail app application client ID>
ATLAS_OTP_GRAPH_CLIENT_SECRET=<current secret value from Microsoft Entra>
ATLAS_OTP_GRAPH_MAILBOX=<sender mailbox address>
```

Atlas can use the existing Radar mail app. The app needs Microsoft Graph application
permission to send mail from the configured mailbox, including admin consent
if using Entra's application `Mail.Send` permission. Store the secret in
the deployment's secret settings. The Outlook calendar uses its existing
`MICROSOFT_*` settings. In development, the default `django` provider uses
the configured Django email backend.

To provision someone, a superuser first creates their Django user under
**Authentication and Authorization → Users**, ensuring the email address is
correct. Then add a record under **Content → Portal user access** and choose:

- **Read-only** — can view portal content and calendar events.
- **Write access** — can additionally create, edit, and delete calendar events.

Turn off **Is enabled** to revoke access immediately. Only superusers can view or
change these access records. For local development, login emails appear in the
Django server console. Production must configure a working email backend, for
example `django.core.mail.backends.smtp.EmailBackend` with the SMTP variables
above.

### Send login codes through Microsoft Graph

On your local machine or deployment server, set these variables in the Django
process environment:

| Variable | Purpose |
| --- | --- |
| `AZURE_TENANT_ID` | Microsoft Entra tenant ID |
| `AZURE_CLIENT_ID` | App registration client ID |
| `AZURE_CLIENT_SECRET` | App registration client secret value |
| `EMAIL_FROM` | Microsoft 365 sender mailbox address |

Atlas selects the Graph email backend when all four variables are set.
To require Graph delivery explicitly, set
`EMAIL_BACKEND=apps.content.graph_email.GraphEmailBackend`. This makes a
missing variable an error when sending mail.

The app needs application-level Microsoft Graph mail sending authorization for
the sender mailbox. If Radar's existing app is approved for that same mailbox
and use, it can also send for Atlas. Keep credentials on the backend and scope
mailbox access to the intended sender. Restart Django after setting the
variables. Use an approved Atlas account to request a code, even in local
development. The Graph credentials above are independent of Outlook calendar
settings.

Django trusts Vite's localhost and 127.0.0.1 origins on port 3000 when
`DJANGO_DEBUG=true`. Set `DJANGO_CSRF_TRUSTED_ORIGINS` to a comma-separated
list of explicit origins if your frontend uses a different origin.

#### Configure Atlas once per machine

Copy `backend/.env.example` to `backend/.env` on your laptop and on the AWS
server. Set `AZURE_CLIENT_SECRET` in each private file to the current secret
value. The example already contains Radar's tenant ID, app ID, and sender
address. Django reads `backend/.env` automatically when it starts. Existing
process environment variables take precedence, including values set by PM2.

Keep `backend/.env` private. Git ignores it, so deploys preserve the server's
copy. On the first deploy with this change, install the updated Python
requirements before restarting Atlas in PM2. Later deploys can reuse the
existing file. An SMTP password is unnecessary for Microsoft Graph.

### Outlook calendar connection

The Resources → Calendar page reads and writes the mailbox's Outlook calendar
directly through Microsoft Graph. Events created, edited, or deleted in Atlas
therefore appear in Outlook immediately, and Outlook changes appear in Atlas on
refresh. Microsoft credentials are used only by Django and are never sent to the
browser.

To connect the production Microsoft 365 tenant:

1. In **Microsoft Entra admin center**, register an application for Atlas.
2. Add the Microsoft Graph **Application** permission `Calendars.ReadWrite` and
   grant tenant-wide admin consent. For least privilege, an Exchange administrator
   should also apply an application access policy that restricts the app to the
   `technology@mozaicrealty.ca` mailbox.
3. Create a client secret (or rotate the existing one), then set the four
   environment variables above on the Django service and restart it.
4. Open the Calendar page and use its refresh button to verify the connection.

Do not put the client secret in Vite variables, source control, or browser-side
code. Rotate it according to the organization's Microsoft 365 credential policy.

Uploaded files are written to `backend/media/`, and collected static assets to `backend/staticfiles/`; both directories are ignored by Git.

### Organizing document files

Administrators can organize documents into folders (including nested folders) from **Content management → Document folders**. A document can be placed in a folder when it is added or edited.

To upload existing directory trees in one step, open **Content management → Documents**, choose **Import folder**, and select the portal pages/categories. You can use the folder picker or drag several folders together onto the drop zone. A preview shows the complete tree before import, and drag-and-drop preserves nested and empty directories as well as their files.

When a local file is selected or imported, Atlas records the file's own last-modified timestamp as the document's **Updated date** instead of replacing it with the upload time. External links and uploads without browser file metadata fall back to the time they were added.

Portal users can search pages, documents, agents, and news from the global header. Document libraries also support file/folder filtering, name or modified-date sorting, an expandable folder grid, and a flat table view with directory and file metadata.

Document cards and table rows link to the permission-protected admin deletion confirmation. Library-level actions add top-level files or folders, while actions beside a folder preselect that folder as the new item's location or parent.

## API endpoints

- `GET` or `DELETE /api/auth/session/` reads or ends the current session
- `POST /api/auth/request-code/` sends a one-time login code to an approved user
- `POST /api/auth/verify-code/` verifies a code and starts the session
- `GET /api/news/` with optional `?search=` filtering
- `GET /api/agents/` with optional `?search=` filtering
- `GET /api/documents/` with optional `?category=` filtering; each document includes its `folder_path`
- `GET /api/calendar/events/?start=<ISO>&end=<ISO>` lists live Outlook events
- `POST /api/calendar/events/` creates an Outlook event
- `PATCH` or `DELETE /api/calendar/events/<event-id>/` updates or deletes an Outlook event


## Planning calculators and dashboard metadata

The Numbers → Calculators provides browser-only CAD mortgage and commission estimates. Mortgage defaults use nominal rates compounded semiannually, with configurable payment frequency, amortization, term, financed insurance premium, extra payments, and ownership costs. The schedule assumes the entered rate continues after the selected term. Insurance eligibility/premiums and lender qualification are not determined automatically. Commission rates are editable illustrations; referral is deducted from the selected side before the brokerage split, then fixed agent costs are deducted. GST/HST on commission is separate from agent earnings.

Run the financial/reporting tests on Node 22.6+ (verified on Node 24):

```bash
node --experimental-strip-types frontend/src/lib/calculators.test.ts
```

The optional `/api/skyslope/numbers/` response supports `dataMode: "live" | "cached"` and an ISO `updatedAt` timestamp with a time-zone offset. Without a declared mode, the UI labels returned numbers as an API snapshot with unknown freshness. Missing timestamps are shown as not provided; retrieval time is separate from source update time. When the endpoint is unavailable or invalid, the UI explicitly identifies demonstration data. This repository does not currently implement that backend endpoint.

Announcement deadlines in `frontend/src/data/announcements.ts` require a verified ISO date (`dueDate`, e.g. `2026-09-30`) and `deadlineVerified: true` before they can be marked overdue. Date boundaries use America/Edmonton. The original September 30 FINTRAC sample has no confirmed year and remains unverified; its Review now link opens the existing FINTRAC resource page, not an acknowledgement-submission workflow.

## Neighbourhood research, support, and retained workspace data

Apply migrations (`python backend/manage.py migrate`) before running this version. The My Atlas interface has been removed, including its personal-performance placeholder, bookmark controls, training checklist, and recent-activity collection. Existing account-backed workspace records and APIs are retained without deleting user data. Toolkit preferences remain account-scoped browser settings.

- `GET /api/workspace/` reads the current user's saved resources, recent activity, and training checklist.
- `POST /api/workspace/` accepts `url`, `title`, `kind` (`page`/`file`), and optional `saved`. Without `saved`, it records a visit; with `saved`, it saves/removes a bookmark without marking a visit.
- `POST /api/workspace/training/` accepts a known training `course` and boolean `completed`.
- `GET/POST /api/support/` lists the current agent's requests or submits a new request. List filters: `department`, `status`, `page`.
- `GET/POST /api/support/<id>/` reads the request history or adds a message. Superusers can also update `status` and view all requests; ordinary write/calendar permission does not grant access to other agents' requests. Department is a queue classification, not an email notification. No email is sent by this workflow. Support administrators work through the Agent Support Desk link in the footer.

Neighbourhood Intelligence starts with six curated Edmonton community profiles and links to school boards, City maps/projects, market research, maps, and listings. It is not a live market or construction feed or a complete regional directory. Individual performance reporting is not connected.

Backend verification: `python backend/manage.py test apps.content` includes request ownership, disabled-user access, administrator-only status changes, history, pagination, workspace isolation, URL validation, and training validation.

The Support Desk is accessible in the footer.

FAQ is available at `/faq/` from the footer, alongside Agent Support Desk, rather than on the homepage.

Homepage Business Insights shares one reporting response with the welcome metrics. It derives average closed-deal value from monthly volume/closed count and uses optional source history and listing categories for its charts. Demo data remains explicitly labelled; no forecasts or conversion rates are inferred.

The homepage and News & Events page have Real Estate, Brokerage, and Training
tabs. Edmonton real estate headlines use Google News RSS, with APITube as
an optional fallback when `APITUBE_API_KEY` is configured. Atlas stores a
rolling 30-day archive of the headlines the providers return. Imports deduplicate
articles, remove expired rows, and retain recent rows during upstream outages.
Atlas uses the RSS image URL when available. For other stories it checks the
Google News search page and matches its thumbnails by Google story ID. Stories
without a usable source image display as text-only rows.

Run `python manage.py migrate` and `python manage.py sync_edmonton_news` from
`backend/` to populate the archive. The portal refreshes the feed on demand
with a six-hour per-worker cache after a nonempty response. Schedule
`sync_edmonton_news` every six hours if you want the archive refreshed without
portal traffic. Allow outbound HTTPS to `news.google.com` and optional
`api.apitube.io`. Brokerage and Training continue to use Atlas news records.

The homepage transaction tiles show active listings, pending transactions, and
closes this month from the optional `/api/skyslope/numbers/` reporting endpoint.
Unavailable reporting displays dashes.


## Homepage charts

Business Insights now uses two standalone chart cards: monthly volume/closed-deal bars and an active-inventory donut with property-type/bedroom tabs, count/percentage modes, and selectable legends. Controls work with keyboard and touch. The charts are no longer displayed on the homepage.

The optional reporting response can additionally include:

```json
{
  "activeListings": 10,
  "pendingTransactions": 2,
  "closedThisMonth": 5,
  "salesVolume": 2500000,
  "dataMode": "cached",
  "updatedAt": "2026-11-06T10:00:00-07:00",
  "history": [{ "month": "2026-10", "closedDeals": 5, "salesVolume": 2500000 }],
  "listingMix": {
    "propertyTypes": [{ "label": "Detached", "count": 7 }, { "label": "Condo", "count": 3 }],
    "bedrooms": [{ "label": "3 bedrooms", "count": 8 }, { "label": "Unspecified", "count": 2 }]
  }
}
```

This is an illustrative API contract, not brokerage data. History allows up to 60 unique `YYYY-MM` records, sorted by month; omitted months remain absent. Each listing breakdown allows up to 12 uniquely named categories, must include unspecified values when applicable, and must sum to `activeListings`. Invalid optional chart fields are omitted without discarding valid company totals. Missing source history/categories produce explicit empty states; synthetic history is never added to valid API responses. Only the demonstration mode uses the separate fixtures in `frontend/src/data/demoReporting.ts` (May–October 2026 examples).

Chart-data validation tests: `node --experimental-strip-types frontend/src/lib/reportingCharts.test.ts`.

### Edmonton City Intelligence

**City Intelligence** and **Neighbourhood Intelligence** read from published
municipal snapshots in the Atlas database. Use **Admin → Municipal snapshots**
to import or refresh City records. The importer needs outbound HTTPS to
`data.edmonton.ca`. The assessment year comes from the coverage period stored
with the published snapshot when the City provides it.

The homepage **Development Watch** tab reads recent permits directly from the City.

| Backend setting | Dataset |
| --- | --- |
| `EDMONTON_BUILDING_DATASET` | General building permits (default `24uj-dj8v`) |
| `EDMONTON_DEVELOPMENT_DATASET` | Development Permits (default `2ccn-pwtu`) |
| `EDMONTON_OPEN_DATA_TOKEN` | Optional private Socrata application token |

Set overrides in `backend/.env` and restart Django. Live permit summaries and
alerts are cached for one day. Permit amounts are declared construction values.

The assessment map uses OpenStreetMap tiles and clusters up to 1,500
residential assessment records per query. **Search this area** reloads points
for the displayed area of Edmonton. Cluster labels count loaded records. The
browser needs access to `tile.openstreetmap.org` for the basemap.

**Neighbourhoods → Neighbourhood Intelligence** uses Edmonton dataset
`65fr-66s6` for interactive boundaries and a searchable list of wards, planning
districts, and effective dates. The backend reads the dataset through its
Socrata resource endpoint and caches it for seven days. Curated profiles are
also available on the page.

The Property Assessment explorer offers map, table, and seven chart views.
Use the left sidebar for record filters and map styling. Chart counts are
based on loaded map records. The timeline shows the City's effective coverage
rather than estimating a historical series from a single snapshot.

### Admin roster and operations

Open **Admin → Upload roster** and select the XLSX workbook. Atlas reads the
`Roster` tab using Name in column A, Email in column C, and the team section
headings. It matches existing accounts by email and puts other roster members
in **Licensed Realtors** and their roster team groups. Uploading the same
workbook again reuses the existing accounts. New users sign in by email code.

The first upload must include both approved administrator emails from the roster.
After a successful upload, Admin is restricted to those two accounts, and other
accounts lose Django staff and superuser flags. An approved administrator with
a newly created account can sign in through the portal before opening Admin.
Atlas reuses the owner's existing Hotmail login when the roster lists their
alternate email. The repair migration restores that login after an earlier
upload.

The Admin dashboard shows portal access status, recent sign-ins and sign-outs,
roster uploads, municipal import runs, and recent admin changes. Only the
owner account can open **Menu visibility**. It controls the header tabs and
subsection links displayed in the portal navigation.

### City data monitoring

City Intelligence and Neighbourhood Intelligence read published database snapshots.
Django Admin lists each City dataset as read-only and provides import controls under
**Municipal snapshots**. Each dataset has a dedicated table with typed City API
columns. The importer keeps snapshot bookkeeping and map indexes in separate tables.

| Refresh cadence | City datasets |
| --- | --- |
| Daily | Building permits `24uj-dj8v`, development permits `2ccn-pwtu` |
| Weekly | Boundaries `65fr-66s6`, parcel addresses `ut27-nrpn`, zoning `fixa-tstc`, overlays `6w3s-58pv`, secondary suites `uz9h-ceya`, historic resources `jgsn-dhai`, assessments `q7d6-ambg`, renewal `dtuf-twc2`, 311 `q7ua-agfg` |
| Monthly | Property information `dkk9-cj3x` |
| Annually | Historical property assessments `qi6a-xuwt` |

Historical property assessments use their own table and schedule. City
Intelligence matches property history by City assessment account number.
Neighbourhood Intelligence shows annual residential averages and the number
of assessments behind each average. Browse historical source fields in Data
Explorer or Django Admin. The initial historical sync is a full paginated
import of the City's multi-year dataset.

Run Django migrations before importing. From `backend/`, the first import is
`python manage.py sync_municipal_data`. The command processes due datasets in
SODA2 pages of up to 1,000 rows across all 13 datasets, ordered by stable row
ID with an explicit offset. The importer reduces page size on timeouts and
oversized responses and saves progress after each page. A retry resumes a staged
copy when its upstream row count and update timestamp still match. Run
`python manage.py sync_municipal_data --retry-failed` to retry failed datasets
immediately.
Atlas publishes completed copies and preserves the previous snapshot if a
refresh fails. The importer stores the current and previous snapshots and
stages a fresh copy during a refresh. Allow disk space for all three states,
especially for assessments and permits.

In Django admin, open **Municipal snapshots** to view schedule, next run, last
successful sync, staged progress, and mapped row counts. Select a dataset and run **Test City API
for selected dataset** for an immediate metadata and sample-row check. Click
**Sync now** beside a dataset to start its full refresh in a background
process. The progress bar updates every two seconds while the admin page is
open. **Queue
selected datasets for manual refresh** marks a dataset due. View **Municipal
import runs** for results, durations from start and finish times, and errors.

On AWS, install a scheduler as the same user as the backend. For the existing
Atlas checkout and Python environment, a `crontab -e` entry can poll every
five minutes:

```cron
*/5 * * * * cd /home/ubuntu/Atlas-Portal-v1/backend && /usr/bin/flock -n /home/ubuntu/.atlas-municipal-sync.lock /home/ubuntu/Atlas-Portal-v1/backend/.venv-atlas/bin/python manage.py sync_municipal_data >> /home/ubuntu/atlas-municipal-sync.log 2>&1
```

Only due datasets issue City requests. The backend needs outbound HTTPS to
`data.edmonton.ca` and can use the optional private `EDMONTON_OPEN_DATA_TOKEN`.
The map basemap uses OpenStreetMap tiles in the browser. The implementation uses
the current Django database and indexed bounding boxes. A PostGIS migration is
a separate deployment project.
