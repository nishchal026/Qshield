/** Backend base URL for direct (non-proxied) API calls. Kept in its own module so API clients can share it without cycles. */
const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL;
export const API_BASE_URL = typeof configuredApiBaseUrl === "string" && configuredApiBaseUrl.trim()
  ? configuredApiBaseUrl.replace(/\/$/, "")
  : "http://localhost:3000";
