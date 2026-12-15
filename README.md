# Watchlist

A private, self-hosted viewing history and broadcast calendar for Jellyfin. Watchlist copies library and watched-state data into its own SQLite database, enriches followed series with episode air dates from TVmaze, and can show trending/upcoming titles from TMDB.

The core rule is deliberate: a sync can add watched history, but it does not silently erase history Jellyfin previously reported. Archiving or pausing a show also never deletes its record.

## What works

- Imports TV series, films, episodes, progress, posters, and provider IDs from a selected Jellyfin user.
- Preserves titles removed from Jellyfin as **History only** records.
- Separates **Following**, **Paused**, and **Archived** from watched/unwatched state.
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

This first release is intentionally a single-household-profile app. It imports one Jellyfin user's state, does not send notifications, and does not write watched changes back to Jellyfin. The schema and API keep tracking state independent so multi-profile support and notifications can be added without changing the history model.

No open-source licence has been selected yet. Add one before inviting outside contributions or distributing modified builds.
