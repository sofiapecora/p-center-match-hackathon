import { config } from "../config.ts";
import type { InputFile } from "./files.ts";

/** A fetched web page: name (host + path) and its main text. */
export interface WebPage { name: string; text: string }
export class WebFetchError extends Error {}

/** http(s) links from free text: one per line, or separated by spaces/commas. */
export function parseUrls(raw: unknown): string[] {
  const urls = String(raw ?? "").split(/[\s,]+/).map((u) => u.trim()).filter((u) => /^https?:\/\/\S+$/i.test(u));
  return [...new Set(urls)];
}

/**
 * Fetches website links through the Python service (POST /api/web/fetch), for the built-in reader. It returns the page text
 * plus linked factsheet PDFs and plan images, and refuses private/internal addresses.
 */
export async function fetchWebSources(urls: string[], signal?: AbortSignal):
    Promise<{ pages: WebPage[]; files: InputFile[]; warnings: string[] }> {
  if (!config.ingest.url) throw new WebFetchError("Website links need the Python service (INGEST_URL is off).");
  let response: Response;
  try {
    response = await fetch(`${config.ingest.url}/api/web/fetch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000),
    });
  } catch {
    throw new WebFetchError(`Website links need the Python service at ${config.ingest.url}. Is it running?`);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { detail?: unknown } | null;
    const detail = Array.isArray(body?.detail) ? (body!.detail as { msg?: string }[])[0]?.msg : body?.detail;
    throw new WebFetchError(`The website links could not be fetched${detail ? `: ${String(detail)}` : ""}.`);
  }
  const body = await response.json() as {
    pages: WebPage[]; files: { name: string; kind: string; data_b64: string }[]; warnings: string[];
  };
  return {
    pages: body.pages,
    files: body.files.map((f) => ({ name: f.name, data: Buffer.from(f.data_b64, "base64") })),
    warnings: body.warnings,
  };
}
