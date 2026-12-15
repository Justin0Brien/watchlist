import path from "node:path";

export const config = {
  port: Number.parseInt(process.env.PORT ?? "8787", 10),
  dataDir: path.resolve(process.env.DATA_DIR ?? "./data"),
  appPassword: process.env.APP_PASSWORD?.trim() || null,
  demoMode: process.env.WATCHLIST_DEMO === "1",
  isProduction: process.env.NODE_ENV === "production",
};
