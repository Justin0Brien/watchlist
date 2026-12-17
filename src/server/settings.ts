import { db } from "./db";
import { decrypt, encrypt } from "./secret-box";
import type { PublicSettings } from "../shared/types";

export interface PrivateSettings extends PublicSettings {
  jellyfinApiKey: string;
  tmdbToken: string;
}

const defaults = {
  jellyfin_url: "",
  jellyfin_user_id: "",
  timezone: process.env.TZ || "Europe/London",
  country: "GB",
  sync_interval_hours: "6",
};

const secretKeys = new Set(["jellyfin_api_key", "tmdb_token", "seerr_api_key", "sonarr_api_key", "radarr_api_key", "sportarr_api_key", "omdb_api_key"]);

export function hasSetting(key: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM settings WHERE key = ?").get(key));
}

export function getSetting(key: string): string {
  const row = db
    .prepare("SELECT value, encrypted FROM settings WHERE key = ?")
    .get(key) as { value: string; encrypted: number } | undefined;
  if (!row) return defaults[key as keyof typeof defaults] ?? "";
  return row.encrypted ? decrypt(row.value) : row.value;
}

export function setSetting(key: string, value: string): void {
  const isSecret = secretKeys.has(key);
  const stored = isSecret && value ? encrypt(value) : value;
  db.prepare(`
    INSERT INTO settings (key, value, encrypted, updated_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      encrypted = excluded.encrypted,
      updated_at = CURRENT_TIMESTAMP
  `).run(key, stored, isSecret && value ? 1 : 0);
}

export function getPrivateSettings(): PrivateSettings {
  const jellyfinUrl = getSetting("jellyfin_url");
  const jellyfinUserId = getSetting("jellyfin_user_id");
  const jellyfinApiKey = getSetting("jellyfin_api_key");
  const tmdbToken = getSetting("tmdb_token");
  return {
    jellyfinUrl,
    jellyfinUserId,
    jellyfinApiKey,
    jellyfinApiKeySet: Boolean(jellyfinApiKey),
    tmdbToken,
    tmdbTokenSet: Boolean(tmdbToken),
    timezone: getSetting("timezone"),
    country: getSetting("country"),
    syncIntervalHours: Number.parseInt(getSetting("sync_interval_hours"), 10) || 6,
    configured: Boolean(jellyfinUrl && jellyfinUserId && jellyfinApiKey),
  };
}

export function getPublicSettings(): PublicSettings {
  const { jellyfinApiKey: _jellyfinApiKey, tmdbToken: _tmdbToken, ...settings } = getPrivateSettings();
  return settings;
}
