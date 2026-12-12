/**
 * Shared live API client for authenticated /api/v1 calls (CBOM ingestion and live intelligence pages).
 * Authentication: the local dev proxy (key held by the Vite dev server, never by the browser) or a key entered
 * by the user and held in memory for this tab only. There is no demo/mock fallback here.
 */
import { ingestionErrorText } from "../cbom/viewModel";
import { API_BASE_URL } from "./adapters";

/**
 * Local development only: the Vite dev server holds the API key and adds it to /qshield-dev-api requests
 * (see vite.config.ts). Always false in production builds.
 */
export const devAuthProxy = import.meta.env.DEV && import.meta.env.VITE_QSHIELD_DEV_AUTH_PROXY === "1";
const BASE_URL = devAuthProxy ? "/qshield-dev-api" : API_BASE_URL;

/** Held in memory for this tab only: never written to localStorage, sessionStorage or cookies. */
let sessionApiKey: string | null = null;
const KEY_PATTERN = /^qsk_[A-Za-z0-9_-]{16,200}$/;

export function setSessionApiKey(key: string): boolean {
  const trimmed = key.trim();
  if (!KEY_PATTERN.test(trimmed)) return false;
  sessionApiKey = trimmed;
  return true;
}
export const clearSessionApiKey = (): void => { sessionApiKey = null; };
export const hasSessionApiKey = (): boolean => sessionApiKey !== null;
/** True when requests can be authenticated: by an entered key, or by the local dev proxy. */
export const canAuthenticate = (): boolean => devAuthProxy || sessionApiKey !== null;

/** Error with a fixed, non-echoing message chosen from the API error code. */
export class LiveApiError extends Error {
  constructor(readonly status: number, readonly code: string | undefined) {
    super(ingestionErrorText(code, status));
  }
}

export async function liveRequest(path: string, init: RequestInit = {}): Promise<unknown> {
  if (!canAuthenticate()) throw new LiveApiError(401, "unauthenticated");
  const headers = new Headers(init.headers);
  if (sessionApiKey !== null) headers.set("Authorization", `Bearer ${sessionApiKey}`);
  headers.set("X-Request-Id", typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `qshield-${Date.now()}`);
  const response = await fetch(`${BASE_URL}${path}`, { ...init, headers, credentials: "omit" });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const code = typeof body === "object" && body !== null && "error" in body && typeof body.error === "object"
      && body.error !== null && "code" in body.error && typeof body.error.code === "string" ? body.error.code : undefined;
    throw new LiveApiError(response.status, code);
  }
  return body;
}

export const dataOf = (body: unknown): unknown => (typeof body === "object" && body !== null && "data" in body ? body.data : undefined);
