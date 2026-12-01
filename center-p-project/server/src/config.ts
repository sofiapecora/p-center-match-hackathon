import dotenv from "dotenv";
import pino from "pino";
import { ROOT } from "./data.ts";

dotenv.config({ path: `${ROOT}.env`, quiet: true });
// An empty line such as "ANTHROPIC_API_KEY=" must not count as a credential.
for (const key of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"]) if (process.env[key] === "") delete process.env[key];
// The SDK refuses two credentials at once. With both set, a proxy gets the token and the direct API gets the key.
if (process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_AUTH_TOKEN)
  delete process.env[process.env.ANTHROPIC_BASE_URL ? "ANTHROPIC_API_KEY" : "ANTHROPIC_AUTH_TOKEN"];

const env = process.env;
export const config = {
  port: Number(env.PORT || 8787),
  host: env.HOST || "127.0.0.1",
  demo: env.DEMO === "1",
  maxFileMb: Number(env.MAX_FILE_MB || 25),
  maxFiles: 5,
  maxUrls: 3,      // website links per request; fetched by the Python service at `ingest.url`
  timeouts: { extract: Number(env.TIMEOUT_EXTRACT_MS || 60_000), explain: Number(env.TIMEOUT_EXPLAIN_MS || 45_000) },
  // The team's Python plan reader (backend/ in the repository root, started by `npm run ingest`).
  // INGEST_URL=off uses only the built-in reader.
  ingest: {
    url: /^(off|0|false|none)$/i.test(env.INGEST_URL ?? "") ? "" : (env.INGEST_URL || `http://127.0.0.1:${env.INGEST_PORT || 8790}`).replace(/\/+$/, ""),
    timeoutMs: Number(env.TIMEOUT_INGEST_MS || 210_000),
  },
  models: {
    triage: env.MODEL_TRIAGE || "claude-haiku-5-5",
    extract: env.MODEL_EXTRACT || "claude-sonnet-5-5",
    explain: env.MODEL_EXPLAIN || "claude-sonnet-5-5",
    ask: env.MODEL_ASK || "claude-sonnet-5-5",
  },
  // Refusal fallback is a beta that proxies may not support, so it defaults to off behind a proxy.
  useFallbacks: env.USE_FALLBACKS ? env.USE_FALLBACKS === "1" : !env.ANTHROPIC_BASE_URL,
  hasKey: () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
};

export const log = pino({
  level: env.LOG_LEVEL || (env.VITEST ? "silent" : "info"),
  redact: ["req.headers.authorization", 'req.headers["x-api-key"]', "*.apiKey", "*.authToken"],
});
