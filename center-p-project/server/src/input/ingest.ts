/*
 * Bridge to the team's Python plan reader (`backend/` in the repository root, FastAPI).
 *
 * It reads PDFs and plan images with Claude: page text is filtered to verified passages, every
 * drawing is checked for being a plan, spaces and printed sizes are read, sizes without a print
 * are measured with the plan's scale, and everything is structured into one card per hall.
 * With a location it also looks up the surroundings on OpenStreetMap (transport, parking,
 * neighbours, terrain). This module sends the inputs to POST /api/chat/upload and turns the
 * answer into this app's SiteCard. When the service is not running, app.ts falls back to the
 * built-in reader (llm/extract.ts).
 */
import sharp from "sharp";
import { z } from "zod";
import { siteCardSchema, type Confidence, type Provenance, type SiteCard, type StageTiming, type Zone } from "../../../shared/src/index.ts";
import { config, log } from "../config.ts";
import { LlmError } from "../llm/client.ts";
import { InputError } from "../llm/extract.ts";
import { detectKind, type InputFile } from "./files.ts";
import { zoneId } from "./merge.ts";

/** The service is not configured, not running or failed: use the built-in reader instead. */
export class IngestUnavailable extends Error {}

const PROVENANCES = ["stated", "derived_from_drawing", "measured_from_drawing", "user_provided", "map_data", "assumed", "unknown"] as const;
type PyProvenance = (typeof PROVENANCES)[number];
const cardValue = z.object({
  value: z.unknown().optional(),
  provenance: z.enum(PROVENANCES).catch("unknown"),
  note: z.string().nullish(),
}).catch({ value: null, provenance: "unknown", note: null });
type CardValue = z.infer<typeof cardValue>;
const pySiteCard = z.object({
  name: z.string(), kind: z.string().catch("hall"),
  setting: cardValue, ceiling_height_m: cardValue, dimensions_m: cardValue, reported_area_m2: cardValue, usable_area_m2: cardValue,
  water_access: cardValue, obstacles: cardValue, surface: cardValue, alterations: cardValue, parking: cardValue,
  available_hours: cardValue, existing_users: cardValue, sport_candidate: cardValue,
  details: z.record(z.string(), z.array(z.string())).catch({}),
  missing: z.array(z.string()).catch([]),
  conflicts: z.array(z.string()).catch([]),
});
type PySiteCard = z.infer<typeof pySiteCard>;
/** The part of the Python ChatResponse this app uses. Unknown keys are ignored. */
export const ingestResponseSchema = z.object({
  documents: z.array(z.string()).catch([]),
  location: z.object({ lat: z.number().nullish(), lon: z.number().nullish(), note: z.string().nullish() }).nullish().catch(null),
  map_features: z.object({ address: z.object({ text: z.string().nullish() }).nullish().catch(null) }).passthrough().nullish().catch(null),
  sites: z.array(pySiteCard),
  facility: pySiteCard.nullish().catch(null),
  plans: z.array(z.object({
    file: z.string(), page: z.number().nullish(), image_type: z.string().catch("plan"), title: z.string().nullish(),
    spaces: z.array(z.object({ name: z.string(), sport_candidate: z.boolean().catch(false), reason: z.string().catch(""), printed_sizes: z.string().nullish() })).catch([]),
  })).catch([]),
  unassigned_facts: z.array(z.string()).catch([]),
  warnings: z.array(z.string()).catch([]),
});
export type IngestResponse = z.infer<typeof ingestResponseSchema>;

const SOURCE: Record<PyProvenance, [string, Confidence]> = {
  stated: ["document text", "high"],
  derived_from_drawing: ["printed on a floor plan", "medium"],
  user_provided: ["typed by user", "high"],
  measured_from_drawing: ["estimated from drawing, measured with the plan's scale", "low"],
  map_data: ["OpenStreetMap", "medium"],
  assumed: ["assumed", "low"],
  unknown: ["not found", "low"],
};
const TAGS: Record<string, string> = { map_data: "OpenStreetMap", user_provided: "typed by user", measured_from_drawing: "measured on a plan", derived_from_drawing: "from a plan" };
const DETAIL_LABEL: Record<string, string> = { support_spaces: "support spaces", sound_noise: "sound and noise", public_transport: "public transport", water_nearby: "water nearby" };
const TEXT_FIELDS = [["parking", "parking"], ["alterations", "alterations"], ["available_hours", "available hours"], ["existing_users", "current use"]] as const;
const GATE_LABEL: Record<string, string> = {
  setting: "indoor or outdoor", ceiling_height_m: "clear ceiling height", dimensions_m: "length and width", usable_area_m2: "usable area",
  clear_rectangle_m: "free floor rectangle", surface: "floor or surface", available_hours: "available hours",
};

const provenance = (cv: CardValue): Provenance => {
  const [source, confidence] = SOURCE[cv.provenance];
  return { source: (cv.note ? `${source} (${cv.note})` : source).slice(0, 300), confidence, confirmed: false };
};
const positive = (v: unknown, max: number) => (typeof v === "number" && v > 0 && v <= max ? v : null);
/** "stands: x [user_provided]" -> "stands: x (typed by user)" */
const untag = (text: string) => text.replace(/\s*\[([a-z_]+)\]/g, (_, tag: string) => ` (${TAGS[tag] ?? tag.replace(/_/g, " ")})`).trim();
const isMap = (cv: CardValue) => cv.provenance === "map_data";

function toZone(card: PySiteCard, index: number, used: Set<string>): Zone {
  const fp: Record<string, Provenance> = {};
  const set = <K extends keyof Zone>(zone: Zone, key: K, value: Zone[K] | null, cv: CardValue) => {
    if (value == null || value === "") return;
    zone[key] = value as Zone[K];
    fp[key] = provenance(cv);
  };
  const kind: Zone["kind"] = card.kind === "room" ? "room" : card.kind === "outdoor_area" ? "outdoor_area" : "hall";
  const zone: Zone = { id: zoneId(card.name, index, used), name: card.name.slice(0, 120) || `Space ${index + 1}`, kind, setting: kind === "outdoor_area" ? "outdoor" : "unknown", stand_sides: 0, field_provenance: fp };

  const s = card.setting.value;
  if (s === "indoor" || s === "outdoor") set(zone, "setting", s, card.setting);
  const dims = card.dimensions_m.value;
  if (Array.isArray(dims) && dims.length === 2) {
    const [a, b] = dims.map((d) => positive(d, 2000));
    if (a && b) { set(zone, "L", Math.max(a, b), card.dimensions_m); set(zone, "W", Math.min(a, b), card.dimensions_m); }
  }
  set(zone, "ceiling", positive(card.ceiling_height_m.value, 100), card.ceiling_height_m);
  // An assumed or measured usable area is just length x width (of the box on the plan). The engine
  // computes that itself, and a stored copy would go stale when the user corrects L or W.
  if (!["assumed", "measured_from_drawing"].includes(card.usable_area_m2.provenance)) set(zone, "area_m2", positive(card.usable_area_m2.value, 5_000_000), card.usable_area_m2);
  if (typeof card.water_access.value === "boolean") set(zone, "water", card.water_access.value, card.water_access);
  if (typeof card.surface.value === "string") set(zone, "surface", card.surface.value.slice(0, 300), card.surface);
  if (typeof card.obstacles.value === "string") set(zone, "obstacles", card.obstacles.value.slice(0, 500), card.obstacles);
  const stands = card.details.spectators?.map(untag).join("; ");
  if (stands) set(zone, "stands", stands.slice(0, 300), { value: stands, provenance: /typed by user/.test(stands) ? "user_provided" : "stated", note: null });
  return zone;
}

/** Python ChatResponse -> SiteCard. Pure, so it is tested without the service. */
export function toSiteCard(res: IngestResponse, base: SiteCard["project"]): SiteCard {
  const support = new Set<string>(), notes = new Set<string>(), missing = new Set<string>();
  const addFacts = (card: PySiteCard, prefix: string) => {
    for (const [key, label] of TEXT_FIELDS) {
      const cv = card[key];
      // The reader copies facility-wide values onto every hall; the facility card already gave them.
      if (prefix && cv.note === "facility-wide" && res.facility) continue;
      if (typeof cv.value === "string" && cv.value) support.add(`${isMap(cv) ? "" : prefix}${label}: ${untag(cv.value)}${isMap(cv) ? " (OpenStreetMap)" : ""}`.slice(0, 300));
    }
    for (const [group, items] of Object.entries(card.details)) {
      if (group === "spectators" && prefix) continue; // already on the zone as "stands"
      for (const item of items) support.add(`${/\[map_data\]/.test(item) ? "" : prefix}${DETAIL_LABEL[group] ?? group.replace(/_/g, " ")}: ${untag(item)}`.slice(0, 300));
    }
  };
  if (res.facility) addFacts(res.facility, "");

  // Halls first; spaces a plan marks as unusable for sport (stores, changing rooms) become support facts.
  const rank = (c: PySiteCard) => (c.sport_candidate.value === true ? 0 : c.sport_candidate.value === false ? 2 : 1);
  const ordered = [...res.sites].sort((a, b) => rank(a) - rank(b));
  const places = ordered.filter((c) => c.sport_candidate.value !== false);
  const kept = (places.length ? places : ordered).slice(0, 12);
  for (const c of ordered) if (!kept.includes(c)) {
    const reason = c.sport_candidate.value === false && c.sport_candidate.note ? ` (${c.sport_candidate.note})` : "";
    support.add(`space on the plan: ${c.name}${reason}`.slice(0, 300));
  }

  const used = new Set<string>();
  const zones = kept.map((card, i) => {
    const zone = toZone(card, i, used);
    const prefix = kept.length > 1 || res.facility ? `${zone.name}: ` : "";
    addFacts(card, prefix);
    for (const field of card.missing) missing.add(`${zone.name}: ${GATE_LABEL[field] ?? field.replace(/_/g, " ")} not found`);
    for (const c of card.conflicts) notes.add(`${zone.name}: sources disagree: ${c}`);
    if (card.sport_candidate.value === false) notes.add(`${zone.name}: the plan suggests it does not suit sport${card.sport_candidate.note ? `: ${card.sport_candidate.note}` : ""}`);
    return zone;
  });
  if (!zones.length) {
    zones.push({ id: "Z1", name: "Site", kind: base.type === "outdoor" ? "outdoor_area" : "hall", setting: base.type === "outdoor" ? "outdoor" : "unknown", stand_sides: 0, field_provenance: {} });
    notes.add("No hall, room or area with sport-relevant facts was found.");
  }

  for (const plan of res.plans) {
    const where = plan.page ? `page ${plan.page} of ${plan.file}` : plan.file;
    const spaces = plan.spaces.map((s) => `${s.name}${s.printed_sizes ? ` ${s.printed_sizes}` : ""}${s.sport_candidate ? "" : " (not for sport)"}`).join("; ");
    notes.add(`Plan read on ${where}${plan.title ? ` (${plan.title})` : ""}: ${spaces || "no spaces listed"}`);
  }
  for (const f of res.unassigned_facts) notes.add(`Not tied to a space: ${f}`);
  for (const w of res.warnings) notes.add(`Reader: ${w}`);
  const address = res.map_features?.address?.text;
  if (address) notes.add(`Address from OpenStreetMap: ${address}`);

  const lat = res.location?.lat, lng = res.location?.lon;
  const location = base.location ?? (lat != null && lng != null ? { lat, lng } : undefined);
  const card: SiteCard = {
    project: { ...base, location },
    zones,
    shared_support: [...support].slice(0, 40),
    missing: [...missing].map((m) => m.slice(0, 300)).slice(0, 60),
    conflicts: [],
    notes: [...notes].map((n) => n.slice(0, 600)).slice(0, 60),
  };
  return siteCardSchema.parse(card) as SiteCard;
}

const safeName = (name: string) => name.replace(/[^\p{L}\p{N} ._-]+/gu, "_").slice(0, 80) || "upload";

async function buildForm(files: InputFile[], text: string, location: SiteCard["project"]["location"], urls: string[] = []): Promise<FormData> {
  const form = new FormData();
  for (const file of files) {
    const name = safeName(file.name);
    const kind = detectKind(file.data);
    if (!kind) throw new InputError(`${name}: only PDF, PNG, JPEG and WebP files are accepted.`);
    if (kind === "pdf") form.append("pdfs", new Blob([new Uint8Array(file.data)], { type: "application/pdf" }), name);
    else if (kind === "webp") {
      // The Python reader takes PNG and JPEG only.
      const png = await sharp(file.data, { limitInputPixels: 100_000_000 }).png().toBuffer().catch(() => { throw new InputError(`${name}: the image could not be read.`); });
      form.append("images", new Blob([new Uint8Array(png)], { type: "image/png" }), name.replace(/\.webp$/i, "") + ".png");
    } else form.append("images", new Blob([new Uint8Array(file.data)], { type: `image/${kind}` }), name);
  }
  if (text.trim()) form.set("text", text.trim());
  if (location) form.set("location", `${location.lat}, ${location.lng}`);
  if (urls.length) form.set("urls", urls.join("\n"));     // the service fetches pages + linked PDFs/plans
  form.set("analyze", "false");                         // this app runs its own engine; skip the Python sport analysis
  return form;
}

let probed: { at: number; ok: boolean } | null = null;
/** Is the plan reader up? Cached for 15 s so /api/health stays fast. */
export async function ingestAvailable(): Promise<boolean> {
  if (!config.ingest.url) return false;
  if (probed && Date.now() - probed.at < 15_000) return probed.ok;
  const ok = await fetch(`${config.ingest.url}/openapi.json`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
  probed = { at: Date.now(), ok };
  return ok;
}

export async function ingestSite(
  files: InputFile[], text: string, project: SiteCard["project"],
  progress: (message: string) => void = () => {}, signal?: AbortSignal, urls: string[] = [],
): Promise<{ siteCard: SiteCard; timings: StageTiming[] }> {
  if (!config.ingest.url) throw new IngestUnavailable("The plan reader is switched off (INGEST_URL=off).");
  if (!files.length && !text.trim() && !project.location && !urls.length) throw new InputError("Add a file, a website link, some text or a location to read.");
  const form = await buildForm(files, text, project.location, urls);
  const started = Date.now();
  const timeout = AbortSignal.timeout(config.ingest.timeoutMs);
  const steps = [files.length && `${files.length} file(s)`, urls.length && `${urls.length} website link(s)`, text.trim() && "your text", project.location && "the location"].filter(Boolean);
  progress(`Sending ${steps.join(", ")} to the plan reader.`);
  if (files.length) progress("Plans are checked page by page; printed sizes are read and the rest is measured with the plan's scale.");
  if (project.location) progress("Looking up the surroundings on OpenStreetMap: transport, parking and neighbours.");
  const ticker = setInterval(() => progress(`Still reading (${Math.round((Date.now() - started) / 1000)} s).`), 15_000);

  let response: Response;
  try {
    response = await fetch(`${config.ingest.url}/api/chat/upload`, { method: "POST", body: form, signal: AbortSignal.any([timeout, ...(signal ? [signal] : [])]) });
  } catch (error) {
    clearInterval(ticker);
    if (timeout.aborted) throw new LlmError(`The plan reader ran past ${Math.round(config.ingest.timeoutMs / 1000)} s.`);
    if (signal?.aborted) throw error;
    probed = { at: Date.now(), ok: false };
    throw new IngestUnavailable("The plan reader is not running.");
  }
  try {
    const body: any = await response.json().catch(() => null);
    if (response.status === 422) {
      const detail = typeof body?.detail === "string" ? body.detail : Array.isArray(body?.detail) ? body.detail[0]?.msg : null;
      throw new InputError(`The plan reader rejected the input${detail ? `: ${String(detail).slice(0, 200)}` : "."}`);
    }
    if (!response.ok || !body) {
      log.warn({ status: response.status }, "plan reader failed");
      throw new IngestUnavailable(`The plan reader answered ${response.status}.`);
    }
    const parsed = ingestResponseSchema.safeParse(body);
    if (!parsed.success) {
      log.warn({ issue: parsed.error.issues[0]?.path.join(".") }, "plan reader answer has an unexpected shape");
      throw new IngestUnavailable("The plan reader answered in an unexpected format.");
    }
    const res = parsed.data;
    const ms = Date.now() - started;
    progress(`Plan reader: ${res.sites.length} space(s), ${res.plans.length} plan(s) read in ${Math.round(ms / 1000)} s.`);
    return { siteCard: toSiteCard(res, project), timings: [{ stage: "plan reader", model: "python backend", ms }] };
  } finally {
    clearInterval(ticker);
  }
}
