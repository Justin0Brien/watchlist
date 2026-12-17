import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "./config";
import { baselineSchema, migrate } from "./migrations";

fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });

export const db = new Database(path.join(config.dataDir, "watchlist.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

// The original (version 0) schema. Later changes live in migrations.ts so
// existing databases are upgraded in place, after an automatic backup.
db.exec(baselineSchema);
migrate(db, config.dataDir);

export function closeDatabase() {
  db.close();
}
