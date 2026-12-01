/*
 * Starts the team's Python plan reader (FastAPI app in ../backend) for the Node server.
 * It gets the credentials from this project's .env, so there is one place to set them.
 * Without uv or the Python project the script only prints a note and idles: the app then
 * uses its built-in reader, and `npm run dev` keeps running.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const APP = fileURLToPath(new URL("../", import.meta.url));
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const idle = (message: string) => {
  console.log(`[ingest] ${message} The app uses its built-in reader.`);
  setInterval(() => {}, 1 << 30);
};
let stopping = false;
const onStop = (stop: () => void) => { for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, stop); };
onStop(() => { stopping = true; process.exit(0); });

const fileEnv = existsSync(`${APP}.env`) ? dotenv.parse(readFileSync(`${APP}.env`)) : {};
const env: Record<string, string | undefined> = { ...fileEnv, ...process.env };
for (const key of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"]) if (!env[key]) delete env[key];
// Same rule as server/src/config.ts: never send two credentials at once.
if (env.ANTHROPIC_API_KEY && env.ANTHROPIC_AUTH_TOKEN) delete env[env.ANTHROPIC_BASE_URL ? "ANTHROPIC_API_KEY" : "ANTHROPIC_AUTH_TOKEN"];
const port = env.INGEST_PORT || "8790";

if (/^(off|0|false|none)$/i.test(env.INGEST_URL ?? "")) idle("INGEST_URL=off.");
else if (env.INGEST_URL && !/^https?:\/\/(127\.0\.0\.1|localhost):/.test(env.INGEST_URL)) idle(`INGEST_URL points to ${env.INGEST_URL}; not starting a local service.`);
else if (!existsSync(`${REPO}backend/ingest/plan_reader.py`)) idle("backend/ingest/plan_reader.py is missing in the repository root.");
else if (spawnSync("uv", ["--version"], { stdio: "ignore" }).error) idle("uv is not installed (https://docs.astral.sh/uv/).");
else {
  console.log(`[ingest] starting the plan reader on http://127.0.0.1:${port}`);
  const child = spawn("uv", ["run", "--project", REPO, "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", port], { cwd: REPO, env: env as NodeJS.ProcessEnv, stdio: "inherit" });
  process.removeAllListeners("SIGINT").removeAllListeners("SIGTERM");
  onStop(() => {
    stopping = true;
    child.kill("SIGTERM");
    setTimeout(() => process.exit(0), 3000).unref();
  });
  child.on("exit", (code, signal) => {
    if (stopping || signal || !code) process.exit(0);
    idle(`The plan reader stopped (exit ${code}). If uv sync failed on Python 3.15, run "uv sync -p 3.14" in the repository root.`);
  });
}
