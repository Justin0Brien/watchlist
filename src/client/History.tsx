import { useEffect, useState } from "react";
import { api } from "./api";

export function IntegrationSettings() {
  const [connections, setConnections] = useState<Array<{service: string; url: string; apiKeySet: boolean; source: string; apiKey?: string; clearApiKey?: boolean}>>([]);
  const [results, setResults] = useState<Array<{service: string; ok: boolean; message: string}>>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { void api<typeof connections>("/integrations/settings").then(setConnections).catch(reason => setMessage(reason.message)); }, []);
  const change = (service: string, values: {url?: string; apiKey?: string; clearApiKey?: boolean}) => setConnections(current => current.map(item => item.service === service ? {...item,...values} : item));
  const save = async (service: string) => {
    const item = connections.find(value => value.service === service)!;
    setBusy(true); setMessage(""); setResults([]);
    try {
      const saved = await api<typeof connections>(`/integrations/settings/${service}`, {method: "PUT", body: JSON.stringify({url: item.url, apiKey: item.apiKey || undefined, clearApiKey: item.clearApiKey})});
      setConnections(current => current.map(value => value.service === service ? saved.find(result => result.service === service)! : value));
      setMessage(`${service} connection saved. You can test it below.`);
    } catch (reason) {setMessage((reason as Error).message);} finally {setBusy(false);}
  };
  return <section className="settings-section settings-content"><h2>Server connections</h2><p className="connection-hint">Save each connection, then test. Blank key fields keep the saved key.</p>
    {connections.map(item => <fieldset className="connection-fields" key={item.service} disabled={busy}><legend>{item.service === "seerr" ? "Seerr" : item.service === "sonarr" ? "Sonarr" : "Radarr"}</legend><label className="field"><span>Server URL</span><input type="url" value={item.url} onChange={event => change(item.service,{url:event.target.value})} placeholder="http://192.168.1.156:5055" /></label><label className="field"><span>API key{item.apiKeySet ? ` · configured${item.source === "environment" ? " via environment" : ""}` : " · needed"}</span><input type="password" autoComplete="new-password" value={item.apiKey || ""} placeholder={item.apiKeySet ? "Leave blank to keep current key" : "Paste API key"} onChange={event => change(item.service,{apiKey:event.target.value})} /></label>{item.apiKeySet && <label className="clear-key"><input type="checkbox" checked={item.clearApiKey || false} onChange={event => change(item.service,{clearApiKey:event.target.checked})} />Remove saved key</label>}<button type="button" className="button secondary" onClick={() => void save(item.service)}>Save {item.service} connection</button></fieldset>)}
    <button type="button" className="button secondary" disabled={busy} onClick={async () => {setBusy(true);try {setResults(await api<typeof results>("/integrations"));} catch(reason){setMessage((reason as Error).message);}finally{setBusy(false);}}}>Test saved connections</button><button type="button" className="button secondary" disabled={busy} onClick={async () => {setBusy(true);setMessage("Refreshing statuses…");try {setMessage((await api<string[]>("/integrations/refresh", {method: "POST"})).join(" · ") || "Add API keys to enable status refresh");}catch(reason){setMessage((reason as Error).message);}finally{setBusy(false);}}}>Refresh title statuses</button>{results.map(result => <p key={result.service}>{result.service}: {result.message}</p>)}{message && <p role="status">{message}</p>}</section>;
}

type History = {total: number; matched: number; entries: Array<{id: number; title: string; watchedOn: string; mediaId: number | null; episodeId: number | null}>};
export function NetflixHistory() {
  const [history, setHistory] = useState<History | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [dateOrder, setDateOrder] = useState("auto");
  useEffect(() => {void api<History>("/history/netflix").then(setHistory);}, []);
  return <section className="settings-section settings-content"><h2>Netflix history</h2><p>{history?.total || 0} viewing entries · {history?.matched || 0} matched to films/episodes</p><label className="field"><span>CSV date format</span><select value={dateOrder} disabled={busy} onChange={event => setDateOrder(event.target.value)}><option value="auto">Automatic (Netflix month/day default)</option><option value="mdy">Month / day / year</option><option value="dmy">Day / month / year</option></select></label><label className="field"><span>Import Netflix CSV (overlap is deduplicated)</span><input type="file" disabled={busy} accept=".csv,text/csv" onChange={async event => {
    const input = event.currentTarget;
    const file = input.files?.[0]; if (!file) return;
    setBusy(true); setMessage("Importing viewing history…");
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("Please use a CSV smaller than 5 MB");
      const buffer = await file.arrayBuffer(); const bytes = new Uint8Array(buffer);
      const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
      const csv = new TextDecoder(encoding).decode(buffer);
      const result = await api<{added: number; duplicates: number; skipped: number; skippedRows: number[]}>("/history/netflix", {method: "POST", body: JSON.stringify({csv, dateOrder})});
      setMessage(`${result.added} added, ${result.duplicates} duplicates skipped${result.skipped ? `; ${result.skipped} blank-title rows skipped (${result.skippedRows.join(", ")})` : ""}`); setHistory(await api<History>("/history/netflix"));
      window.dispatchEvent(new Event("watchlist-history-changed"));
    } catch (reason) {setMessage(`Import failed: ${(reason as Error).message}`);} finally {setBusy(false);input.value="";}
  }} /></label>{message && <p role="status">{message}</p>}<details onToggle={event => setExpanded(event.currentTarget.open)}><summary>View original entries / review unmatched</summary>{expanded && history?.entries.map(entry => <p key={entry.id}>{entry.watchedOn} · {entry.title} {entry.episodeId ? "✓ Episode matched" : entry.mediaId ? "Title matched; review episode" : "Unmatched"}</p>)}</details></section>;
}
