import { useCallback, useEffect, useState } from "react";
import { api, errorMessage } from "./api";
import { InlineError, LoadingBlock, formatDate, useOpenTitle, useHistoryChanged } from "./ui";
import type { CreditsData, EpisodeDetailsData, PersonCredit, PersonDetailsData } from "../shared/types";

function useMetadata<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  useHistoryChanged(useCallback(() => setRetry(value => value + 1), []));
  useEffect(() => {
    let active = true;
    setData(null); setError(null);
    if (path) api<T>(path).then(value => { if (active) setData(value); }).catch(reason => { if (active) setError(errorMessage(reason)); });
    return () => { active = false; };
  }, [path, retry]);
  return { data, error, retry: () => setRetry(value => value + 1) };
}

function PeopleGrid({ people, onPerson }: { people: PersonCredit[]; onPerson: (id: number) => void }) {
  return <div className="people-grid">{people.map(person => <button key={person.id} className="person-card" onClick={() => onPerson(person.id)}>
    {person.imageUrl ? <img src={person.imageUrl} alt="" loading="lazy" /> : <span className="person-placeholder" aria-hidden="true">{person.name.slice(0, 1)}</span>}
    <strong>{person.name}</strong><small>{person.roles.join(" · ") || person.department || "Credit"}</small>
    {person.guest && <small>Guest appearance</small>}
  </button>)}</div>;
}

function CreditsList({ data }: { data: CreditsData }) {
  const [person, setPerson] = useState<number | null>(null);
  if (person) return <PersonPanel key={person} id={person} onBack={() => setPerson(null)} />;
  return <>
    {data.note && <p className="muted small">{data.note}</p>}
    <h4>Cast</h4>
    {data.cast.length ? <PeopleGrid people={data.cast.slice(0, 12)} onPerson={setPerson} /> : <p className="muted">No cast listed for this selection.</p>}
    {data.cast.length > 12 && <details><summary>More cast ({data.cast.length - 12})</summary><PeopleGrid people={data.cast.slice(12)} onPerson={setPerson} /></details>}
    <h4>Crew</h4>
    {data.crew.length ? Object.entries(data.crew.reduce<Record<string, PersonCredit[]>>((groups, person) => { (groups[person.department ?? "Production"] ??= []).push(person); return groups; }, {})).map(([department, people]) =>
      <details key={department} className="crew-department"><summary>{department} ({people!.length})</summary><PeopleGrid people={people!} onPerson={setPerson} /></details>) : <p className="muted">No crew listed for this selection.</p>}
  </>;
}

export function CreditsPanel({ kind, id }: { kind: "movie" | "series"; id: number }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const { data, error, retry } = useMetadata<CreditsData>(open ? `/credits/${kind}/${id}?all=${all ? 1 : 0}` : null);
  return <section className="dialog-section credits-panel">
    <button className="text-button" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? "Hide cast & crew" : "Explore cast & crew"}</button>
    {open && <>
      {kind === "series" && <label className="credits-spoilers"><input type="checkbox" checked={all} onChange={event => setAll(event.target.checked)} />Show whole-series credits (may reveal future appearances)</label>}
      {error ? <><InlineError message={error} /><button className="text-button" onClick={retry}>Try again</button></> : data ? <CreditsList key={String(all)} data={data} /> : <LoadingBlock label="Loading credits…" />}
      <Attribution />
    </>}
  </section>;
}

export function EpisodeInformation({ id, watched, overview }: { id: number; watched: boolean; overview: string | null }) {
  const [open, setOpen] = useState(false);
  const { data, error, retry } = useMetadata<EpisodeDetailsData>(open ? `/episodes/${id}/details` : null);
  return <div className="episode-information">
    <button className="text-button" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? "Hide episode details" : watched ? "Episode details & credits" : "Reveal episode details & credits (spoilers)"}</button>
    {open && <div className="episode-expanded">
      {error ? <><InlineError message={error} />{overview && <p>{overview}</p>}<button className="text-button" onClick={retry}>Try again</button></> : data ? <>
        <h4>{data.title}</h4>{data.imageUrl && <img className="episode-still" src={data.imageUrl} alt="" loading="lazy" />}
        <p>{[data.date && formatDate(data.date), data.runtime && `${data.runtime} min`, data.rating && `TMDB ${data.rating.toFixed(1)}/10`].filter(Boolean).join(" · ")}</p>
        <p>{data.overview || overview || "No synopsis available."}</p><CreditsList data={data.credits} /><Attribution />
      </> : <LoadingBlock label="Loading episode details…" />}
    </div>}
  </div>;
}

function PersonPanel({ id, onBack }: { id: number; onBack: () => void }) {
  const { data, error, retry } = useMetadata<PersonDetailsData>(`/people/${id}`);
  const openTitle = useOpenTitle();
  return <div className="person-panel">
    <button className="text-button" onClick={onBack}>← Back to credits</button>
    {error ? <><InlineError message={error} /><button className="text-button" onClick={retry}>Try again</button></> : !data ? <LoadingBlock /> : <>
      <header className="person-header">{data.imageUrl && <img src={data.imageUrl} alt="" />}<div><h3>{data.name}</h3><p>{data.knownFor}</p></div></header>
      <h4>Where have I seen their work?</h4>
      <p className="muted small">Episode matches use credits loaded so far. Series credits alone do not confirm an appearance in an episode you watched.</p>
      {data.history.length ? <ul className="person-history">{data.history.map(entry => <li key={`${entry.kind}-${entry.localId}`}>
        <button className="text-button" onClick={() => openTitle({ kind: entry.kind, id: entry.localId, library: true })}>{entry.title}</button>
        <span>{entry.verified ? entry.kind === "series" ? `Credited in ${entry.episodes} watched ${entry.episodes === 1 ? "episode" : "episodes"}` : "Watched film" : "Watched show · episode appearance unverified"}</span>
        {entry.roles.length > 0 && <span>{entry.roles.join(" · ")}</span>}
        <small>{entry.lastWatched ? `Last watched ${formatDate(entry.lastWatched, true)}` : "Watched date unknown"}</small>
      </li>)}</ul> : <p>No matches in your watched library yet.</p>}
      <details><summary>Biography & personal details (may contain spoilers)</summary>
        <p>{data.biography || "No biography available."}</p>
        <dl className="facts">{[["Born", data.birthday && `${formatDate(data.birthday, true)}${data.birthplace ? ` · ${data.birthplace}` : ""}`], ["Died", data.deathday && formatDate(data.deathday, true)], ["Also known as", data.aliases.join(", ")]].filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </details>
      <details><summary>Film & TV credits ({data.filmography.length}; may contain spoilers)</summary>
        <ul className="person-history">{data.filmography.map(entry => <li key={`${entry.kind}-${entry.id}`}>
          <button className="text-button" onClick={() => openTitle({ kind: entry.kind, id: entry.id, library: false })}>{entry.title}</button>
          <small>{[entry.kind === "movie" ? "Film" : "TV", entry.date?.slice(0, 4), ...entry.roles].filter(Boolean).join(" · ")}</small>
        </li>)}</ul>
      </details>
      <p><a className="text-button" href={`https://www.themoviedb.org/person/${id}`} target="_blank" rel="noreferrer">View on TMDB ↗</a>{data.imdbId && <> · <a className="text-button" href={`https://www.imdb.com/name/${data.imdbId}/`} target="_blank" rel="noreferrer">IMDb ↗</a></>}</p>
    </>}
  </div>;
}

function Attribution() {
  return <p className="attribution">Credits and images: <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer">TMDB</a>. This product uses the TMDB API but is not endorsed or certified by TMDB.</p>;
}
