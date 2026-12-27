import { CardTimezone } from "./card-clock";
import { useAppearance } from "./appearance";
import { ActivitySync } from "./ActivitySync";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarDays, Compass, Home, LibraryBig, LoaderCircle, Menu, Settings, X } from "lucide-react";
import { api, errorMessage } from "./api";
import { TitleDialog } from "./TitleDialog";
import { ToastHost } from "./toast";
import { Brand, TitleContext, type TitleTarget } from "./ui";
import { HomePage } from "./pages/Home";
import { LibraryPage } from "./pages/Library";
import { CalendarPage } from "./pages/Calendar";
import { DiscoverPage } from "./pages/Discover";
import { SettingsPage } from "./pages/Settings";
import { LoginScreen, Onboarding } from "./pages/Setup";
import type { DashboardData, PublicSettings } from "../shared/types";

type Bootstrap = { settings: PublicSettings; dashboard: DashboardData };
type AuthState = { authenticated: boolean; enabled: boolean };
export type Navigate = (to: string, options?: { replace?: boolean }) => void;

function useLocation() {
  const read = () => ({ path: window.location.pathname, search: window.location.search });
  const [location, setLocation] = useState(read);
  useEffect(() => {
    const onPopState = () => setLocation(read());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  const navigate = useCallback<Navigate>((to, options) => {
    if (options?.replace) window.history.replaceState({}, "", to);
    else {
      window.history.pushState({}, "", to);
      window.scrollTo({ top: 0 });
    }
    setLocation(read());
  }, []);
  return [location, navigate] as const;
}

export function App() {
  useAppearance();
  const [location, navigate] = useLocation();
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState<TitleTarget | null>(null);

  const load = useCallback(async () => {
    try {
      const authState = await api<AuthState>("/auth/status");
      setAuth(authState);
      if (authState.authenticated) setBootstrap(await api<Bootstrap>("/bootstrap"));
    } catch (loadError) {
      setError(errorMessage(loadError, "Watchlist could not start"));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (error) return <FatalState message={error} onRetry={() => { setError(null); void load(); }} />;
  if (!auth) return <LoadingScreen />;
  if (!auth.authenticated) return <LoginScreen onLogin={() => { setAuth({ ...auth, authenticated: true }); void load(); }} />;
  if (!bootstrap) return <LoadingScreen />;
  if (!bootstrap.settings.configured && bootstrap.dashboard.stats.libraryItems === 0) {
    return <Onboarding onComplete={(settings) => { setBootstrap({ ...bootstrap, settings }); navigate("/"); }} />;
  }

  const { path, search } = location;
  const titleRoute=path.match(/^\/title\/(series|movie|sport)\/(\d+)$/);
  return <CardTimezone.Provider value={bootstrap.settings.timezone||"Europe/London"}><TitleContext.Provider value={setTitle}>
    <ActivitySync/>
    <Shell path={path} navigate={navigate}>
      {titleRoute ? <div className="page"><TitleDialog key={path+search} kind={titleRoute[1] as "series"|"movie"|"sport"} id={Number(titleRoute[2])} library={new URLSearchParams(search).get("library")==="1"} inline onClose={()=>history.length>1?history.back():navigate("/library")}/></div> : path === "/library" ? <LibraryPage search={search} navigate={navigate} />
        : path === "/calendar" ? <CalendarPage />
          : path === "/discover" ? <DiscoverPage navigate={navigate} />
            : path === "/settings" ? <SettingsPage initial={bootstrap.settings} onSave={(settings) => setBootstrap({ ...bootstrap, settings })} />
              : <HomePage initial={bootstrap.dashboard} navigate={navigate} />}
    </Shell>
    {title && <TitleDialog key={`${title.kind}-${title.id}-${title.library}`} {...title} inline onClose={() => setTitle(null)} />}
    <ToastHost />
  </TitleContext.Provider></CardTimezone.Provider>;
}

const navigation = [
  ["/", "Home", Home],
  ["/calendar", "Calendar", CalendarDays],
  ["/library", "Library", LibraryBig],
  ["/discover", "Discover", Compass],
] as const;

function NavLink({ to, navigate, active, label, children, onNavigate }: {
  to: string; navigate: Navigate; active: boolean; label: string; children: ReactNode; onNavigate?: () => void;
}) {
  return <a href={to} className={active ? "active" : ""} aria-label={label} aria-current={active ? "page" : undefined} onClick={(event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    navigate(to);
    onNavigate?.();
  }}>{children}</a>;
}

function Shell({ path, navigate, children }: { path: string; navigate: Navigate; children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const toolbar=useRef<HTMLElement>(null);
  useEffect(()=>{const measure=()=>document.documentElement.style.setProperty("--shell-overlay-height",`${toolbar.current?.getBoundingClientRect().height??64}px`);const observer=new ResizeObserver(measure);if(toolbar.current)observer.observe(toolbar.current);measure();return()=>observer.disconnect();},[]);
  const pageName = navigation.find(([href]) => href === path)?.[1] ?? (path.startsWith("/title/")?"Title details":"Settings");
  return <div className="app-shell">
    <aside className={`sidebar ${menu ? "open" : ""}`}>
      <div className="sidebar-head"><Brand /><button className="icon-button close-menu" onClick={() => setMenu(false)} aria-label="Close menu"><X /></button></div>
      <nav className="main-nav">
        {navigation.map(([href, label, Icon]) => <NavLink key={href} to={href} label={label} navigate={navigate} active={path === href} onNavigate={() => setMenu(false)}><Icon size={20} /><span>{label}</span></NavLink>)}
      </nav>
      <div className="sidebar-spacer" />

    </aside>
    {menu && <button className="scrim" onClick={() => setMenu(false)} aria-label="Close menu" />}
    <div className="main-column">
      <header className="topbar" ref={toolbar}>
        <button className="icon-button menu-button" onClick={() => setMenu(true)} aria-label="Open menu"><Menu /></button>
        <div className="mobile-brand">{pageName}</div>
        <div className="topbar-right"><NavLink to="/settings" label="Settings" navigate={navigate} active={path === "/settings"}><span className="avatar"><Settings size={17} /></span></NavLink></div>
      </header>
      <main>{children}</main>
    </div>
    <nav className="bottom-nav">
      {navigation.map(([href, label, Icon]) => <NavLink key={href} to={href} label={label} navigate={navigate} active={path === href}><Icon size={20} /><span>{label}</span></NavLink>)}
    </nav>
  </div>;
}

function LoadingScreen() { return <div className="loading-screen"><Brand /><LoaderCircle className="spin" /></div>; }
function FatalState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="loading-screen"><Brand /><div className="fatal-card"><h1>Watchlist couldn’t start</h1><p>{message}</p><button className="button primary" onClick={onRetry}>Try again</button></div></div>;
}
