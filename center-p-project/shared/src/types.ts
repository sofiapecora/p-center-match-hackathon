export type Verdict = "WI" | "MI" | "NS";
export const VERDICT_LABEL: Record<Verdict, string> = {
  WI: "Worth investigating",
  MI: "More information needed",
  NS: "Not suitable under the stated requirements",
};
export const RANK: Record<Verdict, number> = { WI: 0, MI: 1, NS: 2 };
export const worseOf = (a: Verdict, b: Verdict): Verdict => (RANK[a] >= RANK[b] ? a : b);

export interface Gate {
  site_field: "ceiling_height_m" | "setting" | "clear_rectangle_m" | "usable_area_m2" | "max_clear_length_m" | "water_access";
  op: ">=" | "==" | "fits" | "threshold_unknown";
  value?: number | string | boolean | number[] | null;
  strength: "hard" | "soft" | "unknown";
  applies_if?: { setting?: string };
  alternative_group?: string;
  [k: string]: unknown;
}
export interface Rec {
  id: string; sport: string; discipline: string; format: string; criterion: string; criterion_no: number | null;
  label: string; value: unknown;
  importance: "mandatory" | "preferred" | "not_assessed";
  evidence: "federation_verified" | "preliminary" | "missing";
  use: "gate" | "reason" | "context";
  setting: string | null; gate: Gate | null; conditions: string | null; source_url: string | null;
  related_record_ids?: string[];
  [k: string]: unknown;
}
export interface Variant {
  key: string; name: string; rect_m: [number, number]; permanent: boolean; derived: boolean; how: string;
  checks: string[]; basis: string[]; floor_rule: string | null; verify: { text: string; ids: string[] }[];
}
export interface Pair { pair: [string, string]; relation: "side_by_side" | "time_share" | "separate_rooms"; conditional: boolean; note: string; ids: string[] }
export interface Contact { name: string; contact_person: string; email: string; phone?: string }
export interface Sport { name: string; swedish_name?: string; federation: Contact; [k: string]: unknown }
export interface FloorRule { surface_pattern: string; downgrade: boolean; note: string; record_ids: string[] }
export interface EngineConfig { sport_order: string[]; gap_m: number; slot_names: string[]; floor_rules: Record<string, FloorRule> }
export interface SourceConflict { id: string; topic: string; values: string[]; ask?: string; related_record_ids: string[] }

/** Everything the engine needs. The browser gets the same object from /api/data. */
export interface EngineData {
  version: string;
  records: Rec[];
  sports: Record<string, Sport>;
  variants: Record<string, Variant[]>;
  pairs: Record<string, Pair>;
  config: EngineConfig;
  conflicts: SourceConflict[];
}

export type Confidence = "high" | "medium" | "low";
export interface Provenance { source: string; confidence: Confidence; confirmed: boolean; evidence_quote?: string }
export type ZoneKind = "hall" | "room" | "outdoor_area" | "existing_hall";
export interface Zone {
  id: string; name: string; kind: ZoneKind;
  L?: number | null; W?: number | null; ceiling?: number | null; area_m2?: number | null;
  /** Corner points in metres for a non-rectangular space (see shape.ts). L and W are then its bounding box. */
  outline?: [number, number][] | null;
  setting: "indoor" | "outdoor" | "unknown";
  /** Buildings planned on this area, length × width in metres. They are drawn, kept clear of, and not matched.
   *  Undefined: not decided yet (the description may still name some); [] = none. */
  buildings?: [number, number][] | null;
  surface?: string; water?: boolean | null;
  stand_sides: 0 | 1 | 2; stands?: string; obstacles?: string;
  field_provenance?: Record<string, Provenance>;
}
export type PermanentAllowed = "yes" | "unknown" | "no";
export interface Project {
  type: "existing_hall" | "conversion" | "renovation" | "new_build" | "outdoor";
  name?: string; municipality?: string; owner?: string;
  permanent_installations_allowed: PermanentAllowed;
  location?: { lat: number; lng: number };
  free_text?: string;
}
export interface FieldConflict { field: string; candidates: { value: string; source: string }[]; resolved?: boolean }
export interface SiteCard { project: Project; zones: Zone[]; shared_support: string[]; missing: string[]; conflicts: FieldConflict[]; notes: string[] }

export interface EngineOptions {
  permanentAllowed: PermanentAllowed; format: Record<string, string>; enabledSports: string[]; slotCount: number;
  /** Units wanted per sport (e.g. AR: 2 ranges). 0 = as many as fit. Missing: see `fillRest`. */
  counts?: Record<string, number>;
  /** Sports without a number in `counts`: "max" (default) = as many as fit, "one" = a single unit.
   *  Set to "one" once the user gives numbers, so nothing else grows on its own. */
  fillRest?: "max" | "one";
}

export interface Check { recordId: string; field: string; strength: "hard" | "soft" | "unknown"; result: "pass" | "fail" | "unknown"; need: string; site: string }
export interface Assessment { verdict: Verdict; checks: Check[]; notes: string[] }
export interface SportResult { verdict: Verdict; bestZoneId: string; variantKey: string; perZone: Record<string, Assessment> }
export interface Piece { c: string; x: number; y: number; l: number; w: number }
/** A planned building where the engine put it; `asked` is the size given, larger than l × w when it had to shrink. */
export interface PlacedBuilding { x: number; y: number; l: number; w: number; asked: [number, number] }
/** A section of a divided space (partition walls indoors, a buffer strip outdoors) around sports kept apart. */
export interface Section { x: number; y: number; l: number; w: number; sports: string[] }
export interface HallPlan {
  zoneId: string; fixed: Piece[]; slots: Piece[][];
  buildings?: PlacedBuilding[];
  /** Per time slot: the sections when the space is divided in that slot (fixed installations included). */
  sections?: Section[][];
}
export interface Plan {
  halls: HallPlan[]; unplaced: [string, string][];
  /** Per placed sport: units on the floor and units asked for (null = as many as fit). */
  units?: Record<string, { placed: number; requested: number | null; byZone?: Record<string, number> }>;
}
export interface Candidate { sports: string[]; verdicts: Verdict[]; worst: Verdict; score: number; conditionalPairs: number; plan: Plan; description: string }
export interface JudgementCheck { recordId: string; status: "pass" | "fail" | "unknown" | "not_applicable"; reason: string; siteField: string }
export interface EngineResult {
  zones: Zone[];
  options: EngineOptions;
  sportOrder: string[];
  perSport: Record<string, SportResult>;
  plan: Plan;
  candidates: Candidate[];
  fitting: boolean;
  judgements?: JudgementCheck[];
}

export interface CitedText { text: string; record_ids: string[] }
export interface Suggestion {
  rank: number; sports: string[]; headline: string;
  why_fits: CitedText[]; conflicts_and_missing: CitedText[];
  verify: (CitedText & { ask: string })[];
  schedule_note: string; confidence: "low" | "medium";
}
export interface SiteQuestion { question: string; why_it_matters: string; could_change: string[] }
export interface ExplainResult { suggestions: Suggestion[]; site_questions: SiteQuestion[] }
export type ExplainSource = "llm" | "fallback" | "demo";
export interface SitePatch { zoneId: string | null; field: string; value: string; source: string }
export interface StageTiming { stage: string; model: string; ms: number; inputTokens?: number; outputTokens?: number; cacheReadTokens?: number }
