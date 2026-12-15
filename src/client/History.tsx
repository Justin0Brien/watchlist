import { useEffect, useState } from "react";
import { api } from "./api";

export function IntegrationSettings() {
  const [results, setResults] = useState<Array<{service: string; ok: boolean; message: string}>>([]);
  const [message, setMessage] = useState("");
  return <section className="settings-section settings-content"><h2>Seerr · Sonarr · Radarr</h2><button type="button" className="button secondary" onClick={() => void api<typeof results>("/integrations").then(setResults).catch(reason => setMessage(reason.message))}>Test connections</button><button type="button" className="button secondary" onClick={() => void api<string[]>("/integrations/refresh", {method: "POST"}).then(result => setMessage(result.join(" · ") || "Add API keys to enable status refresh")).catch(reason => setMessage(reason.message))}>Refresh title statuses</button>{results.map(result => <p key={result.service}>{result.service}: {result.message}</p>)}{message && <p role="status">{message}</p>}</section>;
}

type History = {total: number; matched: number; entries: Array<{id: number; title: string; watchedOn: string; mediaId: number | null; episodeId: number | null}>};
export function NetflixHistory() {
  const [history, setHistory] = useState<History | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {void api<History>("/history/netflix").then(setHistory);}, []);
  return <section className="settings-section settings-content"><h2>Netflix history</h2><p>{history?.total || 0} viewing entries · {history?.matched || 0} matched to films/episodes</p><label className="field"><span>Import Netflix CSV (overlap is deduplicated)</span><input type="file" accept=".csv,text/csv" onChange={async event => {
    const file = event.target.files?.[0]; if (!file) return;
    try {const result = await api<{added: number; duplicates: number}>("/history/netflix", {method: "POST", body: JSON.stringify({csv: await file.text()})}); setMessage(`${result.added} added, ${result.duplicates} duplicates skipped`); setHistory(await api<History>("/history/netflix"));} catch (reason) {setMessage((reason as Error).message);}
  }} /></label>{message && <p role="status">{message}</p>}<details><summary>View original entries / review unmatched</summary>{history?.entries.map(entry => <p key={entry.id}>{entry.watchedOn} · {entry.title} {entry.episodeId ? "✓ Episode matched" : entry.mediaId ? "Title matched; review episode" : "Unmatched"}</p>)}</details></section>;
}
