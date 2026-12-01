import type { EngineData, EngineOptions, EngineResult, ExplainResult, ExplainSource, JudgementCheck, SiteCard, SitePatch, StageTiming } from "@cpm/shared";

export interface Health { ok: boolean; dataVersion: string; models: Record<string, string>; hasKey: boolean; demo: boolean; ingest?: boolean }
export interface ExtractDone { siteCard: SiteCard; timings: StageTiming[]; source: "llm" | "demo"; reader?: "plan reader" | "built-in"; demoKind?: string; totalMs: number }
export interface ExplainDone { result: ExplainResult; source: ExplainSource; demoKind?: string; reason?: string; timings: StageTiming[]; totalMs: number }
export interface AskDone { text: string; patches: SitePatch[]; checked: boolean; timings: StageTiming[] }
export interface CaseBody { siteCard: SiteCard; options: EngineOptions; judgements?: JudgementCheck[]; demo?: boolean }

async function failure(response: Response): Promise<Error> {
  const body = await response.json().catch(() => null);
  return new Error(body?.error ?? `The server answered ${response.status}. Is it running?`);
}
async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw await failure(response);
  return response.json();
}

/** Reads a server-sent event stream from a POST. Resolves with the "result" event. */
async function sse<T>(url: string, init: RequestInit, on: (event: string, data: any) => void, timeoutMs = 150_000): Promise<T> {
  const response = await fetch(url, { method: "POST", signal: AbortSignal.timeout(timeoutMs), ...init }).catch(() => {
    throw new Error("The server could not be reached.");
  });
  if (!response.ok || !response.body) throw await failure(response);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "", result: T | undefined;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const name = /^event: (.*)$/m.exec(block)?.[1] ?? "message";
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "null");
      if (name === "error") throw new Error(data.message);
      if (name === "result") result = data;
      else on(name, data);
    }
  }
  if (result === undefined) throw new Error("The connection closed before a result arrived.");
  return result;
}
const json = (body: unknown): RequestInit => ({ headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const api = {
  health: () => getJson<Health>("/api/health"),
  data: () => getJson<EngineData>("/api/data"),
  sample: () => getJson<SiteCard>("/api/sample"),
  // The plan reader reads every plan and waits for the OpenStreetMap lookup: allow it more time.
  extract: (form: FormData, onProgress: (m: string) => void) => sse<ExtractDone>("/api/extract", { body: form }, (e, d) => e === "progress" && onProgress(d.message), 240_000),
  async analyze(body: CaseBody & { judge: boolean }) {
    const response = await fetch("/api/analyze", { method: "POST", ...json(body), signal: AbortSignal.timeout(100_000) });
    if (!response.ok) throw await failure(response);
    return response.json() as Promise<{ engine: EngineResult; judgement: "done" | "skipped" | "failed"; message?: string; timings: StageTiming[] }>;
  },
  explain: (body: CaseBody, on: { progress(m: string): void; delta(t: string): void }) =>
    sse<ExplainDone>("/api/explain", json(body), (e, d) => { if (e === "progress") on.progress(d.message); if (e === "delta") on.delta(d.text); }),
  ask: (body: CaseBody & { messages: { role: "user" | "assistant"; content: string }[] }) => sse<AskDone>("/api/ask", json(body), () => {}),
};
