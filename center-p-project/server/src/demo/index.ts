/**
 * Demo data for the Fyrishov sample. No model is called.
 * Without recordings: the extraction is written by hand from the fact sheet, and the explanation
 * is built from records by code. After `npm run demo:record` (needs a key) the files in
 * demo/recorded/ replace both.
 */
import { existsSync, readFileSync } from "node:fs";
import { buildFallback, type EngineData, type EngineResult, type ExplainResult, type SiteCard } from "../../../shared/src/index.ts";
import { mergeDrafts } from "../input/merge.ts";
import { ROOT, readJson } from "../data.ts";
import { retrieve } from "../llm/context.ts";
import { validateExplanation } from "../llm/validate.ts";

const recorded = (name: string): any | null => {
  const path = `${ROOT}server/src/demo/recorded/${name}.json`;
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
};

export function demoExtraction(): { siteCard: SiteCard; kind: "recorded" | "hand-written" } {
  const saved = recorded("extraction");
  if (saved) return { siteCard: saved.siteCard, kind: "recorded" };
  const draft = readJson("server/src/demo/fyrishov_draft.json");
  const siteCard = mergeDrafts([{ draft, file: "Faktablad-Hall-A-och-B.pdf", pages: [1, 2] }], { type: "existing_hall", permanent_installations_allowed: "unknown" });
  return { siteCard, kind: "hand-written" };
}

export function demoExplanation(data: EngineData, site: SiteCard, engine: EngineResult): { result: ExplainResult; kind: "recorded" | "built from records" } {
  const saved = recorded("explanation");
  // A recording is only valid for the site and options it was made with, so it is checked again.
  if (saved && !validateExplanation(saved.result, { data, engine, site, records: retrieve(data, engine).records }).length)
    return { result: saved.result, kind: "recorded" };
  return { result: buildFallback(data, engine), kind: "built from records" };
}

export const isFyrishov = (site: SiteCard): boolean => /fyrishov/i.test(site.project.name ?? "");
