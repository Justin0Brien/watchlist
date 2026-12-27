# Watchlist

A private, self-hosted viewing history, calendar and discovery app for Jellyfin.
Watchlist copies your library and watched state into its own SQLite database,
adds broadcast dates, sport sessions and film release dates, and can request
what you're missing through Seerr.

Two rules shape it:

- **A sync adds history but never silently erases it.** Titles removed from
  Jellyfin stay as **History only**; un-ticking something sticks.
- **Only real viewing gets a date.** Catching up on records never shows up as
  "watched today".

## What works

- **Consistent browsing** across Home, Calendar, Library and Discover: shared
  compact poster cards with aligned title, catalogue and personal activity rows,
  responsive columns based on available shelf width, and horizontal cards on
  narrow mobile screens. Sections expand/collapse vertically; More adds
  titles without replacing existing ones. Calendar retains its date navigation.
- **Appearance** defaults to Auto (the device preference), with Light and Dark
  overrides in Settings. Settings has one entry point: the top-right gear.
  The eye/bookmark icon and aqua accents are shared across the app.
- **Sync** runs on its schedule and can be started manually in Settings.
  Opening, focusing or interacting with the app can start a silent background
  sync, with a ten-minute server cooldown and one active sync at a time.
- **TV, Films and Sport are separate** everywhere: Library tabs, calendar,
  counts and filters. Sport is detected from its own Jellyfin library or from
  Sportarr.
- **Watching / Not watching** for shows and sport. Shows you're not watching
  are hidden from Home, the calendar and Library unless you switch on
  **Include shows I'm not watching** in Library.
- **Films** have **Watched today**, **Seen before** (date unknown) and
  **Want to watch**. Release dates of films you want or have requested appear
  in the calendar.
- **Watched dates mean something:**
  - Ticking one episode records it as watched today.
  - Marking a season or a whole show watched records the episodes with no date.
  - Jellyfin playback keeps its real date. Jellyfin's own "mark played", which
    stamps three or more episodes of a show in the same minute, is treated as
    a bulk mark.
  - Netflix CSV rows keep their viewing date.
  - Every change can be undone from the toast that confirms it.
- **Library**:
  - search and sorting;
  - wrapping tag chips for genres, decades, show status and awards;
  - exclusive status/decade choices and AND/OR matching for genre/award tags;
  - themed, keyboard-accessible menus that expand in the page, plus an always
    visible summary of active filters and sorting;
  - filters for progress, network or studio, language, country, age rating,
    collection, availability and requests;
  - a **Collections** view for films.

  Your last tab, sort and options are remembered in the browser, and filters
  are kept in the URL.
- **Title card**:
  - progress counts only episodes that have aired, e.g. "All 58 aired episodes
    watched · 4 more announced";
  - collapsible seasons, and race weekends for sport;
  - ratings and awards;
  - the title's collection;
  - its place in your library or requests, in plain words.
- **Cast, crew and people** (TMDB read token required):
  - photo cards with character names, guest appearances and crew jobs;
  - whole-series aggregate credits, with a spoiler warning; the default TV
    preview uses up to eight recently watched episodes instead;
  - expandable episode synopses, stills, runtime, ratings and episode credits;
  - person biographies, birth details, aliases, IMDb links and film/TV credits;
  - local viewing-history matches for actors and crew, distinguishing confirmed
    episode credits from watched shows with unverified appearances;
  - metadata cached locally for seven days, plus a relational people/credits
    index; unwatching an episode immediately removes it from confirmed matches.

- **Calendar**: Agenda, Week and Month views, TV / Sport / Films chips, and a
  sport-session filter (Practice, Qualifying, Sprint, Race).
- **Discover**:
  - rows built from what you watch: "Because you watch…", "More from BBC Two",
    "More game shows", "Complete your film collections" and "New seasons
    coming";
  - an All view with multiple collapsible sections, plus For you, TV shows,
    Films and By source views;
  - four cards per section, with More appending four and Show fewer restoring
    the preview; responsive portrait grids and narrow-screen horizontal cards,
    without horizontally scrolling rails;
  - titles expand below their grid row with an immediate synopsis and the same
    tracking, requests and credits controls as the title dialog;
  - popular, latest and highest-rated catalogue sorting, with separate released
    and upcoming sections;
  - persistent catalogue and title metadata caches, immediate stale reads with
    background refresh, and background prefetching at startup and every 30 minutes;
  - originating networks including Netflix, Apple TV, Hulu, Disney+, Paramount+,
    Prime Video, BBC One and BBC Two (not regional streaming availability);
  - sections load independently and near the viewport; the first uncached fetch
    still depends on the provider, while later visits reuse stored results;
  - search;
  - award-winner sections for Best Picture, Oscars, BAFTAs, Emmys and Golden
    Globes, including specific category filters. Winners come from Wikidata and
    are matched to TMDB; available local media and hidden titles are excluded.
    Coverage is source-dependent, not a complete awards database;
  - compact cards prioritise identification and personal viewing activity.
    Genres, series totals, status, awards and further catalogue details stay
    available through filters and inline details;
  - **Hide from Discover** for anything you don't want suggested.

Compact card captions normally occupy 95–114 CSS pixels. Adjacent titles share
row heights through CSS subgrid; long text can grow rather than being clipped.
Known viewing dates use the configured viewer timezone and refresh at local
midnight and tab return. Recently watched uses actual viewing events, including
rewatches, and excludes future timestamps. No playback progress is inferred from
episode counts. Library shelves use identified IMDb `/10` ratings when available;
discovery shelves use TMDB `/10` ratings. Unidentified catalogue scores are omitted.
Cards preserve inline expansion, support keyboard activation and browser Back,
and provide a direct title link for opening in another tab.

## Server connections

Open **Settings → Server connections** to enter each service's URL and API key.
**Save and test** checks the connection straight away.

| Service | Used for |
| --- | --- |
| Seerr | Requests, search, discovery, cast, seasons and streaming services |
| Sonarr | Which episodes are in your library, show status, network and language |
| Radarr | Which films are in your library, collections, cinema, digital and disc release dates |
| Sportarr | Sport events, rounds and sessions, with times |
| OMDb | Awards text, IMDb, Rotten Tomatoes and Metacritic scores (key only, free tier allows 1,000 lookups a day) |

Award tags (Oscar, BAFTA, Emmy and Golden Globe winners, Best Picture) also come
from Wikidata, which needs no key.

Keys are encrypted in `/data/watchlist.db` and never returned to the browser.
Leaving a key blank keeps the saved one; **Remove saved key** clears it. Saving
in the UI overrides that service's environment configuration.

For file-based configuration, copy `.env.integrations.example` to
`.env.integrations` and fill in the keys. The file is ignored by Git and
excluded from Docker builds. When running without Docker, Watchlist reads it
directly. On TrueNAS, supply it as an environment file and recreate the
container after editing it:

```yaml
env_file:
  - /mnt/ssd/app_data/watchlist-integrations.env
```

## Requests

The title card shows one plain-language state, for example "Requested · In
cinemas since 15 Dec · no streaming or disc date announced yet" or "In library
· Season 4 airing · 8 of 12 episodes so far". It offers at most one main
action. Seasons you have already watched elsewhere are listed but not
suggested. **Choose seasons** lets you pick any requestable season.

**Cancel request** removes the request in Seerr and stops Radarr or Sonarr
monitoring the title, so nothing more is downloaded. Files already in your
library are kept.

### Automatic requests

Off by default. In **Settings → Automatic requests**, **Preview** lists what
would be requested now; turning it on requests those and then checks again
after every sync. It covers shows you're watching that are continuing or
missing seasons:

- the latest season, when it is announced or missing;
- missing seasons after the first one you watched that still have episodes
  you haven't seen.

Old seasons of long-running shows you only watch new episodes of are left
alone. Each show's title card has a **Get new episodes automatically** switch,
and every automatic request is logged in Settings. Setting a show to Not
watching does not cancel anything.

## Netflix viewing history

Import Netflix viewing-activity CSVs in **Settings → Netflix viewing history**.

- Entries are deduplicated by title and date, so repeat imports are safe.
- Background metadata matching adds unique exact title matches as history-only
  shows or films, even without Jellyfin files. The Library availability filter
  can show titles with or without media files. These can be requested normally
  once identified and connected to Seerr.
- A title-only TV viewing does not establish which episodes were watched.
  Episode credits/progress require exact episode matches.
- Unidentified or ambiguous titles remain visible in the Library's Netflix
  identification section. Matching processes a bounded batch after import and
  during sync, with a one-day retry interval. It never guesses an ambiguous
  title or silently deletes viewing records.
- Entries such as `Show: Episode name` can match without a season marker.
  Full production titles (including films with colons) take precedence; a split
  is accepted automatically only when the show and a unique episode are confirmed.
- For unresolved entries, choose **Find this title in Discover**, open the correct
  result, then choose **Use this title for Netflix history**. This adds the title
  to the library and links related imported entries, preserving viewing dates and
  rewatches without marking unrelated episodes watched. Existing exports do not
  need to be imported again.
- Only exact episode matches update episode watched state; manual identification
  can retain a production-level viewing when the episode remains unknown.
- The importer accepts:
  - quoted `Title,Date` files and ISO dates or `Start Time` exports;
  - comma, semicolon and tab separators;
  - UTF-8 and UTF-16 files.
- Date order is inferred from unambiguous dates. When every date is ambiguous,
  the importer uses Netflix's month/day order; choose **Day / month / year** for
  day-first files.
- A row that can't be read is reported by its number, and the whole import is
  rolled back.
- Rows without a title are skipped and listed.

The history lives in `/data` with the rest of the database. Importing on one
machine does not copy it to another.

## Privacy model

Your viewing history never leaves your server.

- **TVmaze** receives show identifiers and title searches, to find schedules.
- **Seerr, Sonarr, Radarr and Sportarr** are your own servers.
- **TMDB** (directly or through Seerr) receives discovery and search requests.
  Detailed credits send title, episode and person identifiers directly to TMDB.
  Your viewing-history matches are calculated locally. Unidentified Netflix
  title names are searched via Seerr or TMDB for metadata matching; viewing
  dates and CSV contents are not sent.
- **Wikidata and OMDb** receive the IMDb ids of titles in your library, to look
  up awards and ratings.

Jellyfin posters are proxied through Watchlist, so the Jellyfin key is not
exposed to the browser.

## Run locally

Requirements: Node.js 22+ and npm.

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:5173`. For a sample library without a Jellyfin server:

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

### Automatic updates on TrueNAS

For TrueNAS Community Edition 25.04.2.6, follow
[the one-time automatic update setup](deploy/truenas-auto-update.md). A scheduled
task checks for changed images and redeploys Watchlist through TrueNAS, without
opening the YAML editor after every GitHub build.

### Jellyfin API key

In Jellyfin, open **Dashboard → Advanced → API Keys**, create a key named `Watchlist`, and paste it into the setup screen. The key must be able to list users and read the selected user's library. Watchlist does not write to Jellyfin.

### TMDB discovery (optional)

Needed for detailed cast, crew, episode and person information, even when Seerr
is connected. It also enables discovery without Seerr. Create a TMDB account and copy the **API Read Access Token** from the account API settings. Add it under **Settings → TMDB**. TMDB requires attribution for use of its API; the app includes the required notice. Review TMDB's terms before any public or commercial release.

## Backups

Back up the entire mounted `/data` directory, not only `watchlist.db`. It contains:

- `watchlist.db` and its possible WAL/SHM companions;
- `.secret-key`, which is required to decrypt saved provider credentials;
- `backups/`, where Watchlist saves a copy of the database before each schema upgrade (for example `watchlist-before-v1-<time>.db`).

For a filesystem-level backup, stop the container first or take a snapshot of the complete dataset so the SQLite files are mutually consistent. Losing `.secret-key` does not remove viewing history, but saved API credentials will need to be entered again.

To roll back an upgrade, stop the container and replace `watchlist.db` with the copy in `backups/`, removing any `watchlist.db-wal` and `watchlist.db-shm` files.

## Current scope

Watchlist uses one household profile. It imports one Jellyfin user's state, does not send notifications, and does not write watched changes back to Jellyfin.

No open-source licence has been selected yet. Add one before inviting outside contributions or distributing modified builds.
