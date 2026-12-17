# Watchlist improvement plan

17 December 2026 · based on commit `4df04eb`, a full read of the code, and
read-only checks against the live Jellyfin, Seerr, Sonarr and Radarr servers.

## 1. What is behind each complaint

Most of the notes trace back to a handful of specific causes in the code. They
are worth fixing at the root, not just by re-wording labels.

| Note | Cause |
| --- | --- |
| Marking The Rookie watched makes it look watched today | Every "mark watched" stamps the current time on the episode and the show ([repository.ts:154-161](../src/server/repository.ts#L154-L161)). "All aired watched" loops over that ([repository.ts:137-141](../src/server/repository.ts#L137-L141)). Home's "Recently watched" sorts by that timestamp ([repository.ts:216-219](../src/server/repository.ts#L216-L219)). Record-keeping and real viewing are stored in the same field. |
| Pressed "All aired watched" and could not undo it | The library button always sends `watched: true` ([App.tsx:276](../src/client/App.tsx#L276)), and the server has no bulk "unwatch" for a series. Even a per-episode un-tick is re-ticked by the next Jellyfin sync if Jellyfin says "played" ([repository.ts:309](../src/server/repository.ts#L309)). |
| Library text under posters is messy and ambiguous | Cards have no container. Up to seven lines of 9–10 px text plus a dropdown and a button sit loose under each poster ([App.tsx:234-247](../src/client/App.tsx#L234-L247)), with a 24 px gap to the next poster. |
| Close "X" obscured in the title card | The X is a small sticky circle; the text scrolls underneath it, and the area around the circle is not covered ([styles.css:32](../src/client/styles.css#L32)). |
| Dune shows "Seerr · Processing" | This is **Dune: Part Three**. Seerr status 3 means "approved and handed to Radarr". Radarr says the film is in cinemas (since 15 Dec), has no digital release yet and no file. The app prints Seerr's raw code ([seerr.ts:18](../src/server/seerr.ts#L18)) and still shows a disabled "Request film" button. |
| Elsbeth shows 58/62 and "Partly available" | TVmaze lists 62 episodes, of which 4 are future (S4 E9–E12, from 14 Jan). Seerr says "partly available" only because season 4 is still being broadcast: all 58 aired episodes are on disk. The count includes episodes that cannot be watched yet. |
| "Requested" on Discover is pale grey | CSS specificity: the muted-text rule ([styles.css:189](../src/client/styles.css#L189)) outranks the lime availability rule ([styles.css:21](../src/client/styles.css#L21)). |
| Library always opens on "All" | `useState("all")` ([App.tsx:261](../src/client/App.tsx#L261)), with nothing remembered. |
| Formula 1 treated as TV | Jellyfin has a separate **Formula 1** library, but sync imports everything as TV. TVmaze then matched it to Channel 4's *F1 highlights* programme ([sync.ts:39-43](../src/server/sync.ts#L39-L43)), adding **462 phantom "episodes" back to 2016** alongside the 7 real Sportarr sessions. |

## 2. Principles taken from the notes

1. **Three separate worlds: TV, Films, Sport.** They are separated in every view, filter, calendar and count.
2. **Viewing history ≠ record-keeping.** Only real viewing gets a date. Catching up on records never appears as "watched today".
3. **Plain language, no service names.** "In library", "Requested", "Not in library". Seerr, Sonarr and Radarr are named only in Settings.
4. **Buttons look like buttons, and every action can be undone.**
5. **"Watching" / "Not watching"** replaces "Following" / "Not interested". This applies to TV shows and sports leagues, not films. Titles you are not watching are hidden everywhere unless you switch them on in Library.

## 3. Proposed changes

### 3.1 Watch history whose dates mean something

- Add a **viewing activity** table: one row per real viewing, holding show, episode, date and source (Jellyfin playback, Netflix CSV, or a manual tick). Home's "Recently watched" reads only from this table.
- Episode `watched_at` becomes "date known, or unknown". Rules:
  - **Jellyfin playback** keeps its real last-played date. Jellyfin's own "mark series played" stamps every episode with the same instant. If three or more episodes of one show share a timestamp to the minute, it is treated as a bulk mark and gets no date.
  - **Netflix CSV**: the CSV date, as now.
  - **"Mark all aired watched" / "Mark season watched"**: watched, with no date and no activity row.
  - **Ticking one episode**: if it aired in the last 7 days, it is recorded as watched today; otherwise no date.
- **Un-watching sticks.** Store an explicit "you un-ticked this" flag, so the next Jellyfin sync does not silently re-tick it.
- **One-off repair** when this ships: on TrueNAS, existing bulk stamps (for example The Rookie) have their dates cleared, but stay watched. Each show's "last watched" is then recalculated.

### 3.2 Marking watched and unwatched

- Remove the watched button from Library cards entirely. These actions belong in the title card.
- In the title card each season row gets **Mark season watched / unwatched**, plus one **Mark all aired episodes watched**.
- Every bulk action shows a toast, for example "58 episodes marked watched · **Undo**". The server returns the exact episodes it changed, so Undo reverses only those.
- Films get a toggle button: **Mark as watched** ↔ **✓ Watched**.

### 3.3 Library page

**Sections.** Tabs **TV · Films · Sport**, with no "All". The last tab used is remembered, and the tab is also in the URL (`/library?section=tv`), so Back and bookmarks work.

**Cards.** Each card becomes one bordered tile, with poster and text inside the same box and clear space between tiles. It holds only:
- the title;
- one detail line (year · network);
- for TV, a progress line ("40 of 58 aired watched", "Up to date" or "Not started");
- at most one coloured chip on the poster ("New episode", "Requested", "Not in library" or "History only").

There are no controls on the card; tapping anywhere opens the title card.

**Tag chips.** A scrollable row of chips that toggle on and off; several selected chips must all match. The chips come from:
- genres, cleaned up: Jellyfin currently has duplicates such as *Sci-Fi / Science Fiction / Sci-Fi & Fantasy*, *Game Show / Game-Show / Games & Quizzes*, *Reality / Reality TV / Reality-TV* and *Talk / Talk Show / Talk-Show*, which become one chip each;
- decade (1950s … 2020s);
- show status;
- award winners (phase 5).

**Filters panel.**
- Show status: continuing, ended or upcoming.
- My progress: not started, in progress, up to date or finished.
- Decade or year range.
- Network or studio.
- Original language and country.
- Film collection.
- Age rating.
- In library or history only.
- Requested.

**Sort.** A–Z, year, recently added, recently watched, rating, or next episode.

**"Include shows I'm not watching".** A toggle, off by default and remembered.

Filtering runs in the browser, because about 500 titles is small. Filters go in the URL.

**Where the metadata comes from** (all checked against your servers):

| Data | Source |
| --- | --- |
| Genres, keywords, network/studio, age rating, countries, original title, show status/end date, date added | Jellyfin (fields the sync does not request yet ([jellyfin.ts:94](../src/server/jellyfin.ts#L94))) |
| Which section (TV / Films / Sport) | Which Jellyfin library the item lives in: *TV*, *Movies* or *Formula 1* |
| Original language | Sonarr and Radarr (`originalLanguage`); the app already downloads these lists |
| Film collections | Jellyfin's *Collections* library (35 already exist, e.g. Alien, Dune, Die Hard). Fallback: Radarr's TMDB collection (174 of 377 films have one) |
| Award winners | Wikidata or OMDb (see 3.9) |

**Film collections** need no manual work. The Films tab gets a **Collections** view: each collection lists its films, including ones you don't have, with their status (for example "Dune Collection: Dune ✓, Part Two ✓, Part Three · Requested"). Collections you create by hand in Jellyfin appear automatically.

### 3.4 Title card

From top to bottom:

1. **A sticky top bar** with a blurred, semi-opaque background behind the **X**, so it is never obscured.
2. Poster, title, and year · network · genres.
3. **Status row:**
   - TV and sport: a **Watching** toggle button (filled when on; outlined "Watch this show" when off).
   - Films: a **Mark as watched / ✓ Watched** toggle.
   - Beside it, an availability chip that is plainly not a button (the wording is in 3.5).
4. Overview, cast, where it is streaming, and links.
5. **Your progress (TV):** for example "All 58 aired episodes watched · 4 more announced, next 14 Jan". The progress bar counts aired episodes only. Seasons are collapsible, for example "Season 4 · 8 of 8 aired watched · 2 to come".
6. **Library and requests** section (3.5).

Wording changes:

| Today | Proposed |
| --- | --- |
| Seerr · Processing (Dune: Part Three) | **Requested** · In cinemas since 15 Dec; it will download once released digitally |
| Seerr · Partly available (Elsbeth) | **In library** · Season 4 airing (8 of 10 episodes so far) |
| Sonarr · continuing · 58 episodes on disk · Monitored | Continuing · 58 episodes in library |
| 58 / 62 episodes watched | All 58 aired episodes watched · 4 more announced |
| Request via Seerr · [Request film] (disabled) | Replaced by the request state and a single action (3.5) |
| Following / Not interested | Watching / Not watching |
| Open in Seerr ↗ | Manage request ↗ |

### 3.5 Requests, independent of any one service

The server works out one **request state** per title, and the UI only shows that state. The Seerr calls sit behind a small adapter, so a different service could replace it later.

| Films | TV |
| --- | --- |
| In library | In library (complete) |
| Requested · waiting for approval | In library · season N airing |
| Requested · in cinemas / not yet released (dates from Radarr) | Missing N episodes (seasons listed) |
| Requested · downloading | Requested |
| Request failed | Not in library |
| Not in library | |

Each state has at most one main button: **Request**, **Request missing seasons**, **Cancel request** or **Retry**. Choosing individual seasons moves into a collapsed "Choose seasons" panel.

**Cancel request.** Watchlist's Seerr key has admin rights, so it can delete approved requests. Once Seerr has passed a request to Radarr or Sonarr, though, deleting it in Seerr alone does **not** stop the download. That needs a decision (section 6, decision 1).

The same coloured chips appear on Discover and Library cards. This also fixes the pale grey "Requested".

### 3.6 Automatic requests for shows you watch

After each sync, every TV show marked **Watching** that is continuing, or has missing episodes, is checked against Seerr. Anything needed is requested, so Sonarr monitors the show and downloads new episodes as they air.

- **Which seasons:** I recommend the latest season, plus any season with aired episodes you have neither watched nor have on disk. Seasons you have already watched elsewhere are not downloaded. Example: Seerr shows The Rookie seasons 1–4 and 9 as not requested. Only season 9 would be requested, unless you haven't watched 1–4.
- **Preview first:** the first time it runs, Settings shows "These 12 shows would be requested" before anything is sent. After that, every automatic request is logged in Settings.
- Setting a show to Not watching does not cancel anything automatically.

### 3.7 Home

- Remove the subtitles "Your followed shows, in air-date order", "Your durable local history" and "Picked up from Jellyfin".
- **Recently watched** shows real viewing only, at episode level (for example "The Rookie · S8 E6 · yesterday"). Every row opens the title card.
- **Coming up** includes upcoming sport sessions (grouped by race weekend) and excludes Not watching shows.

### 3.8 Calendar

- A view switcher: **Agenda** (today's scrolling list, still the default), **Week** (Mon–Sun columns with previous / next / today) and **Month** (a grid; tapping a day lists it). The choice is remembered.
- Section chips (**TV · Sport · Films**) control what is shown. Sport sessions get their own colour, and you can choose which sessions appear (for example Qualifying and Race only).
- The calendar API already accepts a date range, so the main work is in the client.

### 3.9 Discover, personalised

**Researched and tested live through your existing Seerr connection**, which needs no new keys:

| Source | Live result |
| --- | --- |
| TMDB recommendations per title | *House of Games* → QI, Big Fat Quiz, 8 Out of 10 Cats, What's My Line?, Hollywood Game Night |
| TMDB discovery by network | *BBC Two* → Have I Got News for You, QI, Top Gear, Pointless. Only Connect's record names BBC Two and BBC Four |
| Network + genre combined | Reality on BBC Two → Pointless, Dragons' Den, The Repair Shop |
| TMDB collections | Dune Collection, with each part's library status |

New rows, built from what you watch and own, excluding titles already in your library or marked Not watching:

1. **Because you watch …**: 2–3 rows that rotate, seeded from the shows you have most recently really watched.
2. **More from BBC Two**: your most-watched networks.
3. **More quiz & game shows**: your most-watched tags.
4. **Complete the collection**: missing films from collections you have started.
5. **New seasons coming**: shows you have watched with a return date.

Each Discover card gets a **Hide** option, stored locally and never sent anywhere.

**Other sources (optional, later):**
- **Trakt**: "related shows" from community data, good for niche UK TV. Needs a free API key.
- **TVmaze schedule**: the UK broadcast schedule ("new on UK TV this week"). No key needed.
- **Wikidata**: awards (Oscar, BAFTA, Emmy winners), looked up by IMDb ID. No key needed.
- **OMDb**: an awards summary plus Rotten Tomatoes and Metacritic scores. Needs a free key (1,000 lookups a day).
- **TasteDive**: cross-media "similar" lists, but quality varies.

**Privacy.** This is unchanged for Seerr and TMDB. Wikidata or Trakt would see the IDs of titles in your library, but never your viewing history.

### 3.10 Sport (Sportarr)

**What exists.**
- Jellyfin's *Formula 1* library holds 7 sessions (Qatar and Abu Dhabi 2026).
- The league carries the ID `900000278` in the TVDB slot. That is Sportarr's own ID range, so sport can be detected reliably even before Sportarr is connected.

**What the Sportarr API offers.**
- Key: an `X-Api-Key` header.
- Connection test: `GET /api/system/status`.
- Leagues and events: native `/api/leagues` and `/api/events`.
- Sonarr-compatible endpoints: `/api/v3/series` (leagues), `/api/v3/episode?seriesId=` (events) and `/api/v3/calendar`.
- The wiki does not document event fields, so they must be confirmed against your instance. It is not on the default port 1867, so I need its URL and key.

**Plan.**
- **Settings → Server connections:** add Sportarr (URL and API key, stored encrypted, with a connection test), like the other services.
- **Classification:** items in a sport library, or with a Sportarr league ID, become **Sport**. They are never sent to TVmaze, and the 462 phantom F1 highlight episodes are removed.
- **Sync** pulls events from Sportarr: date and time, round (for example "Abu Dhabi Grand Prix"), session (Practice 1–3, Sprint Qualifying, Sprint, Qualifying, Race), and whether each event is monitored or downloaded. Events are joined to Jellyfin items for watched state.
- **Library → Sport:** league tiles. A league's card lists season → race weekends → sessions, each marked In library, Upcoming or Watched, with **Mark weekend watched** per weekend.
- **Calendar and Home** show upcoming sessions grouped by race weekend. Watching / Not watching applies to the league.

## 4. Groundwork needed first

- **Database migrations, with an automatic backup.** The app currently has no migration mechanism. Add a numbered migration runner. Before migrating, it copies the database to `/data/backups/watchlist-before-vN.db`, so the TrueNAS data is always recoverable.
- **A "sport" kind** for titles. This needs a one-time rebuild of the titles table inside a migration, because SQLite cannot alter a CHECK constraint.
- **Split [App.tsx](../src/client/App.tsx)** into one file per page plus shared components. It currently packs whole components onto single lines, which makes UI changes risky.
- **Fix a performance issue:** each library title currently runs its own "next episode" query ([repository.ts:74](../src/server/repository.ts#L74)). Fold it into the main query before adding more metadata.
- **Tests** for each phase. Phase 1, for example, needs tests that bulk marks get no date, that an un-tick survives a sync, and that the migration repairs The Rookie.

## 5. Order of work

Each phase is one branch and pull request. Merging to `main` builds the image that TrueNAS pulls.

| Phase | Contents | Why first |
| --- | --- | --- |
| **1. Trust and clarity** | Migrations and backups; real viewing dates and the repair; sticky un-watch and Undo; title card redesign (Watching toggle, aired-only progress, close button, plain-language availability); Home subtitles removed; Recently watched clickable; Discover chip colour; Library remembers its tab | Fixes things that are wrong today, with no new integrations |
| **2. Library and calendar** | Metadata sync; TV / Films / Sport sections, with F1 moved to Sport and the phantom episodes removed; cards; tag chips, filters and sorts; Not watching toggle; collections; Week and Month calendar views | The largest UI change; depends on phase 1's migrations |
| **3. Requests** | Request states; Cancel request; automatic requests with preview | Writes to your servers, so it is built on the clearer UI |
| **4. Sportarr** | Connection, event sync, Sport library and calendar | Needs your Sportarr details |
| **5. Discover** | Personalised rows; Hide; optionally awards | Benefits from phase 2's metadata |

## 6. Decisions needed

1. **Cancelling a request that Radarr or Sonarr already has.**
   - (a) Remove the request **and** stop Radarr/Sonarr monitoring the title, which stops downloads and keeps any files. *Recommended.*
   - (b) Remove the Seerr request only; the download may still happen.
   - (c) Also remove the title from Radarr/Sonarr.
2. **Automatic requests.** Which seasons (the recommendation in 3.6, or every missing season), and should it be on by default after the preview?
3. **The date for a single episode tick.** Use the 7-day rule in 3.1, or ask "today or earlier?" each time?
4. **Sportarr** URL and API key.
5. **Award tags.** Wikidata (no key), OMDb (free key), or skip?
6. **Films.** Is Watched / Not watched enough, or do you also want a "Want to watch" list for films? That would put release dates such as Dune: Part Three on the calendar.
