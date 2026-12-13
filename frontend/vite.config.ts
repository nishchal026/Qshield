import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Local-development auth proxy (dev server only, never in builds).
 *
 * When the dev server is started with QSHIELD_DEV_TOKEN_FILE pointing at a file that holds a local-dev API key,
 * requests from this page to /qshield-dev-api/* are forwarded to the API with that key added server-side. The key
 * stays in the dev-server process: it is never sent to, rendered in, or stored by the browser.
 * Requests from other origins are refused, so other sites cannot use the proxy.
 */
const DEV_PROXY_PREFIX = "/qshield-dev-api";
const TOKEN_PATTERN = /^qsk_[A-Za-z0-9_-]{43}$/;

function readDevToken(): string | undefined {
  const file = process.env.QSHIELD_DEV_TOKEN_FILE?.trim();
  if (!file) return undefined;
  const token = readFileSync(file, "utf8").trim();
  if (!TOKEN_PATTERN.test(token)) throw new Error("QSHIELD_DEV_TOKEN_FILE does not contain a Qshield API key.");
  return token;
}

function sameOriginOnly(): Plugin {
  return {
    name: "qshield-dev-proxy-origin-check",
    configureServer(server) {
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        if (!req.url?.startsWith(`${DEV_PROXY_PREFIX}/`)) return next();
        const host = req.headers.host ?? "";
        const origin = req.headers.origin;
        const site = req.headers["sec-fetch-site"];
        const foreignOrigin = origin !== undefined && origin !== `http://${host}`;
        const foreignSite = site !== undefined && site !== "same-origin";
        if (foreignOrigin || foreignSite || !req.url.startsWith(`${DEV_PROXY_PREFIX}/api/v1/`)) {
          res.statusCode = 403;
          res.end();
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig(({ command }) => {
  const token = command === "serve" ? readDevToken() : undefined;
  const target = process.env.QSHIELD_DEV_API_TARGET?.trim() || "http://127.0.0.1:3000";
  return {
    plugins: token ? [react(), sameOriginOnly()] : [react()],
    define: { "import.meta.env.VITE_QSHIELD_DEV_AUTH_PROXY": JSON.stringify(token ? "1" : "") },
    server: token ? {
      proxy: {
        [DEV_PROXY_PREFIX]: {
          target,
          changeOrigin: true,
          rewrite: (path: string) => path.slice(DEV_PROXY_PREFIX.length),
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    } : {},
  };
});
