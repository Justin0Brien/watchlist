import { ThemedSelect } from "../ThemedSelect";
import { useStoredState } from "../ui";
import { applyAppearance } from "../appearance";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Clock3, Download, History, LoaderCircle, LockKeyhole, PlugZap, RefreshCw, ShieldCheck, Sparkles, Tv, Wand2 } from "lucide-react";
import { api, errorMessage, send } from "../api";
import { Field, formatDate, historyChanged } from "../ui";
import type { AutoRequestCandidate, JellyfinTestResult, PublicSettings } from "../../shared/types";

export function SettingsPage({ initial, onSave }: { initial: PublicSettings; onSave: (settings: PublicSettings) => void }) {
  return <div className="page settings-page">
    <header className="page-header"><div><h1>Settings</h1><p className="page-description">Your watch history stays on this server.</p></div></header>
    <AppearanceSettings/>
    <SyncSettings/>
    <ServerConnections />
    <AutomaticRequests />
    <NetflixHistory />
    <GeneralSettings initial={initial} onSave={onSave} />
    <SettingsSection icon={<Sparkles />} title="Credits" description="Metadata providers">
      <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer"><img src="/tmdb-logo.svg" width="100" alt="TMDB" /></a>
      <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
      <p className="muted small">Cast, crew, biographies and episode details are provided by TMDB. Personal viewing matches are calculated on this server. Episode credits are loaded when you explore a title or episode.</p>
    </SettingsSection>
    <SettingsSection icon={<ShieldCheck />} title="Privacy" description="What leaves this server">
      <ul className="plain-list">
        <li>Viewing dates and personal history matches stay on this server. Unidentified Netflix title names are searched through your request service or TMDB to find their metadata.</li>
        <li>To find award winners, the IMDb ids of titles in your library are looked up on Wikidata and, if a key is set, OMDb.</li>
        <li>Discovery and search go through your request service or TMDB. Detailed credits and biographies send title, episode and person identifiers to TMDB; personal viewing matches are calculated locally.</li>
        <li>Before each database upgrade a backup is saved in the <code>backups</code> folder of your data directory.</li>
      </ul>
    </SettingsSection>
  </div>;
}

function SettingsSection({ icon, title, description, children }: { icon: ReactNode; title: string; description: string; children: ReactNode }) {
  return <section className="settings-section"><header><span>{icon}</span><div><h2>{title}</h2><p>{description}</p></div></header><div className="settings-content">{children}</div></section>;
}

type Connection = { service: string; url: string; apiKeySet: boolean; source: string };
type Draft = { url: string; apiKey: string; clearApiKey: boolean };
const serviceInfo: Record<string, { name: string; role: string; placeholder: string; keyOnly?: boolean }> = {
  seerr: { name: "Seerr", role: "Requests, search and discovery", placeholder: "http://192.168.1.10:5055" },
  sonarr: { name: "Sonarr", role: "Which TV episodes are in your library", placeholder: "http://192.168.1.10:8989" },
  radarr: { name: "Radarr", role: "Films in your library and their release dates", placeholder: "http://192.168.1.10:7878" },
  sportarr: { name: "Sportarr", role: "Sport events, sessions and times", placeholder: "http://192.168.1.10:1867" },
  omdb: { name: "OMDb", role: "Awards, IMDb, Rotten Tomatoes and Metacritic ratings (free key, 1,000 lookups a day)", placeholder: "", keyOnly: true },
};

function ServerConnections() {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [results, setResults] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const reset = (list: Connection[]) => {
    setConnections(list);
    setDrafts(Object.fromEntries(list.map((item) => [item.service, { url: item.url, apiKey: "", clearApiKey: false }])));
  };
  useEffect(() => { void api<Connection[]>("/integrations/settings").then(reset).catch((reason) => setMessage(errorMessage(reason))); }, []);
  const change = (service: string, values: Partial<Draft>) => setDrafts((current) => ({ ...current, [service]: { ...current[service], ...values } }));
  const save = async (service: string) => {
    const draft = drafts[service];
    setBusy(service); setMessage(null);
    try {
      reset(await send<Connection[]>(`/integrations/settings/${service}`, "PUT", { url: draft.url, apiKey: draft.apiKey || undefined, clearApiKey: draft.clearApiKey }));
      const tested = await api<Array<{ service: string; ok: boolean; message: string }>>("/integrations");
      setResults(Object.fromEntries(tested.map((result) => [result.service, result])));
    } catch (reason) { setMessage(errorMessage(reason)); }
    finally { setBusy(null); }
  };
  const test = async () => {
    setBusy("test"); setMessage(null);
    try {
      const tested = await api<Array<{ service: string; ok: boolean; message: string }>>("/integrations");
      setResults(Object.fromEntries(tested.map((result) => [result.service, result])));
    } catch (reason) { setMessage(errorMessage(reason)); }
    finally { setBusy(null); }
  };
  const refresh = async () => {
    setBusy("refresh"); setMessage("Refreshing library and request statuses…");
    try {
      const lines = await send<string[]>("/integrations/refresh", "POST");
      setMessage(lines.join(" · ") || "Add API keys to refresh statuses");
      historyChanged();
    } catch (reason) { setMessage(errorMessage(reason)); }
    finally { setBusy(null); }
  };
  return <SettingsSection icon={<PlugZap />} title="Server connections" description="Services Watchlist reads from. Keys are encrypted on this server.">
    <div className="connections">
      {connections.map((item) => {
        const info = serviceInfo[item.service] ?? { name: item.service, role: "", placeholder: "" };
        const draft = drafts[item.service] ?? { url: "", apiKey: "", clearApiKey: false };
        const result = results[item.service];
        return <fieldset className="connection" key={item.service} disabled={Boolean(busy)}>
          <legend><strong>{info.name}</strong>{result && <span className={`chip ${result.ok ? "good" : "warn"} small`}>{result.message}</span>}</legend>
          <p className="muted small">{info.role}</p>
          <div className="form-grid">
            {!info.keyOnly && <Field label="Server URL"><input type="url" value={draft.url} placeholder={info.placeholder} onChange={(event) => change(item.service, { url: event.target.value })} /></Field>}
            <Field label={`API key${item.apiKeySet ? ` · saved${item.source === "environment" ? " (from environment)" : ""}` : ""}`}>
              <input type="password" autoComplete="new-password" value={draft.apiKey} placeholder={item.apiKeySet ? "Leave blank to keep the saved key" : "Paste API key"} onChange={(event) => change(item.service, { apiKey: event.target.value })} />
            </Field>
          </div>
          <div className="action-row">
            {item.apiKeySet && <label className="checkbox small"><input type="checkbox" checked={draft.clearApiKey} onChange={(event) => change(item.service, { clearApiKey: event.target.checked })} />Remove saved key</label>}
            <button type="button" className="button secondary small" onClick={() => void save(item.service)}>{busy === item.service ? "Saving…" : "Save and test"}</button>
          </div>
        </fieldset>;
      })}
    </div>
    <div className="action-row">
      <button type="button" className="button secondary" disabled={Boolean(busy)} onClick={() => void test()}>{busy === "test" ? "Testing…" : "Test all connections"}</button>
      <button type="button" className="button secondary" disabled={Boolean(busy)} onClick={() => void refresh()}><RefreshCw size={15} className={busy === "refresh" ? "spin" : ""} />Refresh statuses now</button>
    </div>
    {message && <p className="form-note" role="status">{message}</p>}
  </SettingsSection>;
}

type LogEntry = { id: number; title: string; seasons: string | null; result: string; createdAt: string };

function AutomaticRequests() {
  const [state, setState] = useState<{ enabled: boolean; log: LogEntry[] } | null>(null);
  const [preview, setPreview] = useState<AutoRequestCandidate[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => { void api<{ enabled: boolean; log: LogEntry[] }>("/auto-requests").then(setState).catch((reason) => setMessage(errorMessage(reason))); }, []);
  const loadPreview = async () => {
    setBusy("preview"); setMessage(null);
    try { setPreview(await api<AutoRequestCandidate[]>("/auto-requests/preview")); }
    catch (reason) { setMessage(errorMessage(reason)); }
    finally { setBusy(null); }
  };
  const setEnabled = async (enabled: boolean) => {
    setBusy("toggle"); setMessage(null);
    try {
      const result = await send<{ enabled: boolean; message: string; log: LogEntry[] }>("/auto-requests", "POST", { enabled });
      setState({ enabled: result.enabled, log: result.log });
      setMessage(result.message || (enabled ? "Automatic requests are on" : "Automatic requests are off"));
      if (enabled) setPreview(null);
      historyChanged();
    } catch (reason) { setMessage(errorMessage(reason)); }
    finally { setBusy(null); }
  };
  return <SettingsSection icon={<Wand2 />} title="Automatic requests" description="Request new and missing seasons of shows you're watching after each sync">
    {!state ? <p className="muted">Loading…</p> : <>
      <p>{state.enabled
        ? "On. After each sync, shows you're watching that are continuing or missing seasons are requested. You can switch this off for a single show in its title card."
        : "Off. Preview what would be requested before switching it on. Seasons you have already watched elsewhere are not requested."}</p>
      <div className="action-row">
        {state.enabled
          ? <button className="button secondary" disabled={Boolean(busy)} onClick={() => void setEnabled(false)}>Turn off</button>
          : <button className="button secondary" disabled={Boolean(busy)} onClick={() => void loadPreview()}>{busy === "preview" ? "Checking your shows…" : preview ? "Check again" : "Preview"}</button>}
        {!state.enabled && preview && <button className="button primary" disabled={Boolean(busy)} onClick={() => void setEnabled(true)}>{busy === "toggle" ? "Requesting…" : preview.length ? `Turn on and request ${preview.length} ${preview.length === 1 ? "show" : "shows"}` : "Turn on"}</button>}
      </div>
      {preview && <div className="preview-list">
        <p className="muted small">{preview.length ? `These ${preview.length} shows would be requested now:` : "Nothing needs requesting right now."}</p>
        <ul>{preview.map((candidate) => <li key={candidate.mediaId}><strong>{candidate.title}</strong><span>{candidate.reason}</span></li>)}</ul>
      </div>}
      {state.log.length > 0 && <details className="log">
        <summary>Recent automatic requests ({state.log.length})</summary>
        <ul>{state.log.map((entry) => <li key={entry.id}><span>{formatDate(entry.createdAt)}</span><strong>{entry.title}</strong><span>{entry.seasons ? `Seasons ${entry.seasons}` : ""} · {entry.result}</span></li>)}</ul>
      </details>}
    </>}
    {message && <p className="form-note" role="status">{message}</p>}
  </SettingsSection>;
}

type NetflixSummary = { total: number; matched: number; entries: Array<{ id: number; title: string; watchedOn: string; mediaId: number | null; episodeId: number | null }> };

function NetflixHistory() {
  const [history, setHistory] = useState<NetflixSummary | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [dateOrder, setDateOrder] = useState("auto");
  useEffect(() => { void api<NetflixSummary>("/history/netflix").then(setHistory).catch(() => undefined); }, []);
  const importFile = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    if (!file) return;
    setBusy(true); setMessage("Importing viewing history…");
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("Please use a CSV smaller than 5 MB");
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
      const csv = new TextDecoder(encoding).decode(buffer);
      const result = await send<{ added: number; duplicates: number; skipped: number; skippedRows: number[] }>("/history/netflix", "POST", { csv, dateOrder });
      setMessage(`${result.added} added, ${result.duplicates} already imported${result.skipped ? `; ${result.skipped} rows without a title skipped (${result.skippedRows.join(", ")})` : ""}`);
      setHistory(await api<NetflixSummary>("/history/netflix"));
      historyChanged();
    } catch (reason) { setMessage(`Import failed: ${errorMessage(reason)}`); }
    finally { setBusy(false); input.value = ""; }
  };
  return <SettingsSection icon={<History />} title="Netflix viewing history" description={history ? `${history.total} entries · ${history.matched} matched to exact episodes or films` : "Import your viewing activity CSV"}>
    <div className="form-grid">
      <Field label="CSV date format"><select value={dateOrder} disabled={busy} onChange={(event) => setDateOrder(event.target.value)}>
        <option value="auto">Automatic (Netflix uses month/day)</option><option value="mdy">Month / day / year</option><option value="dmy">Day / month / year</option>
      </select></Field>
      <Field label="Import CSV" hint="Entries already imported are skipped."><input type="file" disabled={busy} accept=".csv,text/csv" onChange={(event) => void importFile(event.currentTarget)} /></Field>
    </div>
    {message && <p className="form-note" role="status">{message}</p>}
    <details className="log" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary><Download size={13} /> Imported entries</summary>
      {expanded && <ul>{history?.entries.map((entry) => <li key={entry.id}><span>{entry.watchedOn}</span><strong>{entry.title}</strong><span>{entry.episodeId ? "Episode matched" : entry.mediaId ? "Show matched" : "Not matched"}</span></li>)}</ul>}
    </details>
  </SettingsSection>;
}

function GeneralSettings({ initial, onSave }: { initial: PublicSettings; onSave: (settings: PublicSettings) => void }) {
  const [form, setForm] = useState({ ...initial, jellyfinApiKey: "", tmdbToken: "" });
  const [users, setUsers] = useState<Array<{ id: string; name: string }>>([]);
  const [loadingUsers, setLoadingUsers] = useState(Boolean(initial.jellyfinUrl && initial.jellyfinApiKeySet));
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const update = (name: string, value: string | number) => setForm((current) => ({ ...current, [name]: value }));
  useEffect(() => {
    if (!initial.jellyfinUrl || !initial.jellyfinApiKeySet) {
      setLoadingUsers(false);
      return;
    }
    let cancelled = false;
    void send<JellyfinTestResult>("/settings/test-jellyfin", "POST", {
      url: initial.jellyfinUrl,
      userId: initial.jellyfinUserId || undefined,
    }).then((result) => {
      if (!cancelled) setUsers(result.users ?? []);
    }).catch((reason) => {
      if (!cancelled) setMessage({ text: `Could not load Jellyfin profiles: ${errorMessage(reason)}`, ok: false });
    }).finally(() => {
      if (!cancelled) setLoadingUsers(false);
    });
    return () => { cancelled = true; };
  }, [initial.jellyfinApiKeySet, initial.jellyfinUrl, initial.jellyfinUserId]);
  const test = async () => {
    setBusy(true); setLoadingUsers(true); setMessage(null);
    try {
      const result = await send<JellyfinTestResult>("/settings/test-jellyfin", "POST", { url: form.jellyfinUrl, apiKey: form.jellyfinApiKey || undefined, userId: form.jellyfinUserId || undefined });
      setUsers(result.users ?? []);
      setMessage({ text: `Connected to ${result.serverName} ${result.serverVersion}`, ok: true });
    } catch (reason) { setMessage({ text: errorMessage(reason, "Connection failed"), ok: false }); }
    finally { setBusy(false); setLoadingUsers(false); }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage(null);
    try {
      const saved = await send<PublicSettings>("/settings", "PUT", { ...form, jellyfinApiKey: form.jellyfinApiKey || undefined, tmdbToken: form.tmdbToken || undefined });
      onSave(saved);
      setForm((current) => ({ ...current, ...saved, jellyfinApiKey: "", tmdbToken: "" }));
      setMessage({ text: "Settings saved", ok: true });
    } catch (reason) { setMessage({ text: errorMessage(reason, "Could not save settings"), ok: false }); }
    finally { setBusy(false); }
  };
  return <form className="settings-form" onSubmit={save}>
    <SettingsSection icon={<Tv />} title="Jellyfin" description="Your library and what you have played">
      <div className="form-grid">
        <Field label="Server URL"><input value={form.jellyfinUrl} onChange={(event) => update("jellyfinUrl", event.target.value)} autoComplete="url" required /></Field>
        <Field label="Viewing profile"><select value={form.jellyfinUserId} onChange={(event) => update("jellyfinUserId", event.target.value)} disabled={loadingUsers} required>
          {users.length ? users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>) : <option value={form.jellyfinUserId}>{loadingUsers ? "Loading Jellyfin profiles…" : form.jellyfinUserId ? "Current Jellyfin user" : "Test the connection to choose"}</option>}
        </select></Field>
        <Field label={`API key${form.jellyfinApiKeySet ? " · saved" : ""}`}><input type="password" value={form.jellyfinApiKey} onChange={(event) => update("jellyfinApiKey", event.target.value)} placeholder={form.jellyfinApiKeySet ? "Leave blank to keep the saved key" : "Jellyfin API key"} autoComplete="new-password" /></Field>
        <div className="field"><span>&nbsp;</span><button type="button" className="button secondary" onClick={() => void test()} disabled={busy}><RefreshCw size={16} />Test connection</button></div>
      </div>
    </SettingsSection>
    <SettingsSection icon={<Sparkles />} title="TMDB" description="Detailed cast, crew, episode credits and biographies; also enables discovery without a request service">
      <Field label={`API read token${form.tmdbTokenSet ? " · saved" : ""}`} hint="Free for non-commercial use. TMDB is credited in the app.">
        <input type="password" value={form.tmdbToken} onChange={(event) => update("tmdbToken", event.target.value)} placeholder={form.tmdbTokenSet ? "Leave blank to keep the saved token" : "TMDB API read access token"} autoComplete="new-password" />
      </Field>
    </SettingsSection>
    <SettingsSection icon={<Clock3 />} title="Schedule" description="Dates, times and automatic syncs">
      <div className="form-grid three">
        <Field label="Time zone"><input value={form.timezone} onChange={(event) => update("timezone", event.target.value)} /></Field>
        <Field label="Country code"><input value={form.country} maxLength={2} onChange={(event) => update("country", event.target.value.toUpperCase())} /></Field>
        <Field label="Sync every"><select value={form.syncIntervalHours} onChange={(event) => update("syncIntervalHours", Number(event.target.value))}>
          {[1, 3, 6, 12, 24].map((hours) => <option key={hours} value={hours}>{hours} {hours === 1 ? "hour" : "hours"}</option>)}
        </select></Field>
      </div>
    </SettingsSection>
    {message && <div className={`form-message ${message.ok ? "success" : ""}`} role="status">{message.text}</div>}
    <div className="save-bar"><p><LockKeyhole size={15} /> Keys are encrypted in your data directory.</p><button className="button primary" disabled={busy}>{busy && <LoaderCircle className="spin" />}Save settings</button></div>
  </form>;
}

function AppearanceSettings() {
 const [appearance,setAppearance]=useStoredState("appearance","auto");
 return <SettingsSection icon={<Sparkles/>} title="Appearance" description="Auto follows your device’s light or dark appearance"><ThemedSelect label="Colour theme" value={appearance} options={[{value:"auto",label:"Auto (device setting)"},{value:"light",label:"Light"},{value:"dark",label:"Dark"}]} onChange={value=>{setAppearance(value);applyAppearance();window.dispatchEvent(new Event("watchlist-appearance"));}}/></SettingsSection>;
}
function SyncSettings() {
 const [busy,setBusy]=useState(false);const [message,setMessage]=useState("");
 useEffect(()=>{if(!busy)return;const timer=setInterval(()=>{void api<{syncing:boolean}>("/sync/status").then(status=>{if(!status.syncing){setBusy(false);setMessage("Sync finished. Viewing history and library refreshed.");historyChanged();}}).catch(reason=>{setBusy(false);setMessage(errorMessage(reason));});},5000);return()=>clearInterval(timer);},[busy]);
 return <SettingsSection icon={<RefreshCw/>} title="Sync" description="Scheduled sync continues automatically. Activity also starts a background sync when the last attempt is at least ten minutes old."><button className="button secondary" disabled={busy} onClick={()=>{setBusy(true);void api("/sync",{method:"POST"}).then(()=>setMessage("Syncing in the background…")).catch(reason=>{setBusy(false);setMessage(errorMessage(reason));});}}>{busy?"Syncing…":"Sync now"}</button>{message&&<p role="status">{message}</p>}</SettingsSection>;
}
