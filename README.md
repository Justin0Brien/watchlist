# Watchlist

## Server integrations and viewing history

Open **Settings → Server connections** to enter each Seerr, Sonarr and Radarr
server URL and API key. Save each connection, then use **Test saved connections**.
Keys are encrypted in `/data/watchlist.db` and are never returned to the browser.
Leaving a key blank preserves it; **Remove saved key** clears it. Saving in the UI
overrides that service's environment configuration, including after a restart.

For file-based configuration instead, copy `.env.integrations.example` to
`.env.integrations` and fill in the keys. This private file is ignored by Git and
excluded from Docker builds. Local Compose reads it if present. For TrueNAS, you
can supply an environment file instead of entering keys in Settings:

```yaml
env_file:
  - /mnt/ssd/app_data/watchlist-integrations.env
```

Recreate the container after editing this file so it receives the new values.
When running without Docker, Watchlist reads `.env.integrations` directly.
Settings includes connection tests and a status refresh. Seerr requests use its
configured default destination/profile; select seasons explicitly in title
details. Sonarr/Radarr are queried for metadata only.

When Seerr is connected, discovery, cast/synopsis details, season metadata and
regional streaming-provider names use Seerr's read API. A separate TMDB token
is optional and remains a fallback. The app shows Seerr's requested/processing/
available state and disables duplicate requests, including at the server API.
Requests still require pressing the request button in a title's detail dialog.
Discover also searches Seerr's film/TV catalogue, with TMDB search available when
using a direct TMDB token instead. Seerr discovery uses its server's default
region; streaming-provider labels in details use Watchlist's selected country.

Sonarr and Radarr refreshes cache identifiers, continuing/ended/released status,
monitoring and file counts locally. Exact identifiers are preferred; title-only
matches must be unique and agree on year when known. Sonarr episode metadata can
resolve additional Netflix entries. Files on disk never imply an episode was
watched. Refreshes retain previous metadata when a service is offline.

Import Netflix viewing-history CSVs in Settings. Entries are deduplicated by
original title and viewing date. Only exact normalized title and episode matches
update watched state; uncertain entries remain in the original-history list for
review. Repeat imports are safe. This history lives in `/data` alongside the rest
of the database; importing into your local Mac database does not transfer it to
TrueNAS. Import the same CSV files in the TrueNAS app to populate that instance.
The importer accepts quoted `Title,Date` files, ISO dates/`Start Time` exports,
comma/semicolon/tab separators, UTF-8 and UTF-16 exports. Date order is inferred
from unambiguous dates across the file; when every date is ambiguous it defaults
to Netflix's month/day convention. Choose **Day / month / year** explicitly for
such day-first files. Invalid rows identify their row number and the import is
rolled back, so a failed upload cannot leave half a history imported.
Blank-title records sometimes present in older downloads are skipped and their
row numbers are reported in the import result.

Library cards provide separate interest and watched controls. “All aired watched”
marks only episodes with a past broadcast timestamp/date; future and unknown-date
episodes are excluded. “Not interested” removes a title from the calendar without
removing its history. Title details allow individual episode corrections and
recording titles watched on other services. Wikipedia links open a search so you
can choose the right article; no Wikipedia API key is required for this link.

A private, self-hosted viewing history and broadcast calendar for Jellyfin. Watchlist copies library and watched-state data into its own SQLite database, enriches followed series with episode air dates from TVmaze, and can show trending/upcoming titles from TMDB.

The core rule is deliberate: a sync can add watched history, but it does not silently erase history Jellyfin previously reported. Archiving or pausing a show also never deletes its record.

## What works

- Imports TV series, films, episodes, progress, posters, and provider IDs from a selected Jellyfin user.
- Preserves titles removed from Jellyfin as **History only** records.
- Separates **Following** / **Not interested** from watched/unwatched state.
- Finds episode dates and times through the keyless [TVmaze API](https://www.tvmaze.com/api).
- Shows popular and upcoming television and films with an optional TMDB read token.
- Runs a configurable background sync and supports manual syncs.
- Stores all personal viewing data locally in SQLite under `/data`.
- Encrypts Jellyfin and TMDB credentials at rest with AES-256-GCM.
- Offers optional single-user password protection and responsive desktop/mobile layouts.

## Privacy model

Jellyfin credentials and the database stay on your server. TVmaze receives show identifiers/title searches needed to find schedules. TMDB, when enabled, receives generic discovery requests. Neither service receives your watched state, tracking status, or library history.

Poster images from Jellyfin are proxied through Watchlist so the Jellyfin API key is not exposed to the browser. TMDB images are loaded from TMDB's image CDN when discovery is enabled.

## Run locally

Requirements: Node.js 22+ and npm.

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:5173`. For a realistic sample library without a Jellyfin server:

```bash
WATCHLIST_DEMO=1 npm run dev
```

Run the complete verification suite with:

```bash
npm run check
```

## Docker

```bash
docker compose up --build -d
```

The development Compose file publishes `http://localhost:8787` and persists data in `./data`.

## Install on TrueNAS SCALE

TrueNAS SCALE 24.10 and later accepts Docker Compose YAML for custom apps.

1. Create a dataset for the application, for example `/mnt/tank/apps/watchlist`.
2. Make that dataset writable by the container user (the image uses UID/GID `1000:1000` by default), or add an appropriate `user:` line to the YAML for the dataset owner.
3. Push this repository to GitHub. The included workflow publishes multi-architecture images to `ghcr.io/<owner>/watchlist` after every successful push to `main`.
4. In the GitHub package settings, make the container package public if TrueNAS should pull it without registry credentials.
5. In TrueNAS, open **Apps → Discover → Install via YAML**.
6. Copy [deploy/truenas-compose.yml](deploy/truenas-compose.yml), replace the GitHub owner, dataset path, and app password, then save.
7. Open `http://<truenas-address>:30089` and complete Jellyfin setup.

The host port `30089` is intentionally easy to change. The container always listens on `8787`.

### Jellyfin API key

In Jellyfin, open **Dashboard → Advanced → API Keys**, create a key named `Watchlist`, and paste it into the setup screen. The key must be able to list users and read the selected user's library. Watchlist does not write to Jellyfin.

### TMDB discovery (optional)

Create a TMDB account and copy the **API Read Access Token** from the account API settings. Add it under Watchlist **Settings → TMDB discovery**. TMDB requires attribution for use of its API; the app includes the required user-facing notice. Review TMDB's terms before any public or commercial release.

## Backups

Back up the entire mounted `/data` directory, not only `watchlist.db`. It contains:

- `watchlist.db` and its possible WAL/SHM companions;
- `.secret-key`, which is required to decrypt saved provider credentials.

For a filesystem-level backup, stop the container first or take a snapshot of the complete dataset so the SQLite files are mutually consistent. Losing `.secret-key` does not remove viewing history, but saved API credentials will need to be entered again.

## Current scope

Watchlist uses one household profile. It imports one Jellyfin user's state, does not send notifications, and does not write watched changes back to Jellyfin. Manual history and Netflix imports are stored locally. Existing paused/archived records are displayed as “Not interested.”

No open-source licence has been selected yet. Add one before inviting outside contributions or distributing modified builds.
