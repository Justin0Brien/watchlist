import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config";

const COOKIE = "watchlist_session";
const lifetimeSeconds = 30 * 24 * 60 * 60;

function signature(expiry: string): string {
  return crypto.createHmac("sha256", config.appPassword ?? "disabled").update(expiry).digest("base64url");
}

function timingSafeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function parseCookies(request: Request): Record<string, string> {
  return Object.fromEntries(
    (request.headers.cookie ?? "")
      .split(";")
      .map((part) => part.trim().split("="))
      .filter(([key, value]) => key && value)
      .map(([key, value]) => [decodeURIComponent(key), decodeURIComponent(value)]),
  );
}

export function isAuthenticated(request: Request): boolean {
  if (!config.appPassword) return true;
  const cookie = parseCookies(request)[COOKIE];
  if (!cookie) return false;
  const [expiry, suppliedSignature] = cookie.split(".");
  if (!expiry || !suppliedSignature || Number(expiry) < Date.now()) return false;
  return timingSafeEqual(signature(expiry), suppliedSignature);
}

export function requireAuth(request: Request, response: Response, next: NextFunction) {
  if (isAuthenticated(request)) return next();
  response.status(401).json({ error: "Authentication required" });
}

export function login(request: Request, response: Response) {
  if (!config.appPassword) {
    response.json({ authenticated: true, enabled: false });
    return;
  }
  const supplied = typeof request.body?.password === "string" ? request.body.password : "";
  if (!timingSafeEqual(supplied, config.appPassword)) {
    response.status(401).json({ error: "Incorrect password" });
    return;
  }
  const expiry = String(Date.now() + lifetimeSeconds * 1000);
  const value = `${expiry}.${signature(expiry)}`;
  const secure = request.secure || request.headers["x-forwarded-proto"] === "https";
  response.setHeader(
    "Set-Cookie",
    `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${lifetimeSeconds}${secure ? "; Secure" : ""}`,
  );
  response.json({ authenticated: true, enabled: true });
}

export function logout(_request: Request, response: Response) {
  response.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  response.json({ authenticated: false, enabled: Boolean(config.appPassword) });
}
