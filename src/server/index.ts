import { startDiscoveryWarmer } from "./discovery-feed";
import path from "node:path";
import express from "express";
import compression from "compression";
import helmet from "helmet";
import { api } from "./routes";
import { config } from "./config";
import { HttpError } from "./http";
import { seedDemoData } from "./demo";
import { startSyncScheduler } from "./sync";

if (config.demoMode) seedDemoData();

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      "img-src": ["'self'", "data:", "https://image.tmdb.org", "https://static.tvmaze.com", "https://sportarr.net"],
      "connect-src": ["'self'"],
      // Direct TrueNAS/LAN deployments commonly serve plain HTTP. Helmet's
      // default would upgrade same-origin JS/CSS requests to HTTPS, leaving a
      // blank page when no TLS reverse proxy is present.
      "upgrade-insecure-requests": null,
    },
  },
  crossOriginResourcePolicy: { policy: "cross-origin" },
}));
app.use(compression());
app.use(express.json({ limit: "10mb" }));

app.get("/health", (_request, response) => response.json({ ok: true }));
app.use("/api", api);

if (config.isProduction) {
  const clientDir = path.resolve("dist/client");
  app.use(express.static(clientDir, { maxAge: "1d", index: false }));
  app.get("*splat", (_request, response) => response.sendFile(path.join(clientDir, "index.html")));
}

app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  const parseError = error as {type?: string};
  if (parseError?.type === "entity.too.large") return response.status(413).json({error: "Upload is too large. Please use a CSV smaller than 5 MB."});
  if (parseError?.type === "entity.parse.failed") return response.status(400).json({error: "Invalid JSON request"});
  const status = error instanceof HttpError && error.status >= 400 && error.status < 600 ? error.status : 500;
  const message = error instanceof Error ? error.message : "Unexpected server error";
  if (status >= 500) console.error(error);
  response.status(status).json({ error: message });
});

const server = app.listen(config.port, "0.0.0.0", () => {
  console.log(`Watchlist is listening on http://0.0.0.0:${config.port}`);
});
const stopScheduler = startSyncScheduler();
const stopDiscoveryWarmer = startDiscoveryWarmer();

function shutdown() {
  stopScheduler();
  stopDiscoveryWarmer();
  server.close(() => process.exit(0));
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
