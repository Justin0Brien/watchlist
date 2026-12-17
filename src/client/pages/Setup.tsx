import { useState, type FormEvent } from "react";
import { Check, LoaderCircle, LockKeyhole } from "lucide-react";
import { api, errorMessage, send } from "../api";
import { Brand, Field } from "../ui";
import type { JellyfinTestResult, PublicSettings } from "../../shared/types";

export function Onboarding({ onComplete }: { onComplete: (settings: PublicSettings) => void }) {
  const [url, setUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [userId, setUserId] = useState("");
  const [users, setUsers] = useState<Array<{ id: string; name: string }>>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const test = async () => {
    setBusy(true); setMessage(null);
    try {
      const result = await send<JellyfinTestResult>("/settings/test-jellyfin", "POST", { url, apiKey });
      setUsers(result.users ?? []); setUserId(result.users?.[0]?.id ?? "");
      setMessage(`Connected to ${result.serverName} ${result.serverVersion}`);
    } catch (reason) { setMessage(errorMessage(reason, "Connection failed")); }
    finally { setBusy(false); }
  };
  const finish = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage(null);
    try {
      const settings = await send<PublicSettings>("/settings", "PUT", {
        jellyfinUrl: url, jellyfinUserId: userId, jellyfinApiKey: apiKey,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/London", country: "GB", syncIntervalHours: 6,
      });
      await api("/sync", { method: "POST" });
      onComplete(settings);
    } catch (reason) { setMessage(errorMessage(reason, "Setup failed")); }
    finally { setBusy(false); }
  };
  return <div className="onboarding">
    <div className="onboarding-brand"><Brand /><span>Private. Durable. Yours.</span></div>
    <div className="onboarding-grid">
      <section className="onboarding-intro">
        <p className="eyebrow">Welcome to Watchlist</p>
        <h1>Never lose your place again.</h1>
        <p>Connect Jellyfin once. Watchlist copies your viewing history into its own private database, then keeps upcoming episodes within reach.</p>
        <div className="setup-benefits"><span><Check /> History that survives library changes</span><span><Check /> No third-party tracking account</span><span><Check /> Broadcast dates from public metadata</span></div>
      </section>
      <form className="setup-card" onSubmit={finish}>
        <span className="step-pill">Step 1 of 1</span>
        <h2>Connect Jellyfin</h2>
        <p>Create an API key in Jellyfin under Dashboard → API Keys. It stays encrypted on this server.</p>
        <Field label="Server URL"><input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="http://192.168.1.20:8096" autoComplete="url" required /></Field>
        <Field label="API key"><input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="Paste your Jellyfin API key" autoComplete="new-password" required /></Field>
        {users.length > 0 && <Field label="Viewing profile"><select value={userId} onChange={(event) => setUserId(event.target.value)}>{users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</select></Field>}
        {message && <div className={`form-message ${users.length ? "success" : ""}`}>{message}</div>}
        <div className="setup-actions">{users.length === 0
          ? <button className="button primary" type="button" onClick={() => void test()} disabled={busy || !url || !apiKey}>{busy && <LoaderCircle className="spin" />}Test connection</button>
          : <button className="button primary" type="submit" disabled={busy || !userId}>{busy && <LoaderCircle className="spin" />}Finish & sync</button>}</div>
        <p className="fine-print"><LockKeyhole /> Credentials are encrypted at rest and never sent to the browser again.</p>
      </form>
    </div>
  </div>;
}

export function LoginScreen({ onLogin }: { onLogin: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null);
    try { await send("/auth/login", "POST", { password }); onLogin(); }
    catch (reason) { setError(errorMessage(reason, "Sign in failed")); }
    finally { setBusy(false); }
  };
  return <div className="login-screen"><form className="login-card" onSubmit={submit}>
    <Brand />
    <div className="login-icon"><LockKeyhole /></div>
    <h1>Welcome back</h1>
    <p>Enter the private app password configured on your server.</p>
    <Field label="Password"><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" autoFocus /></Field>
    {error && <div className="form-message">{error}</div>}
    <button className="button primary" disabled={busy}>{busy && <LoaderCircle className="spin" />}Unlock Watchlist</button>
  </form></div>;
}
