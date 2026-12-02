import { z } from "zod";

const provenance = z.object({
  source: z.string(), confidence: z.enum(["high", "medium", "low"]), confirmed: z.boolean(), evidence_quote: z.string().optional(),
});
const dim = z.number().positive().max(2000).nullish();
export const zoneSchema = z.object({
  id: z.string().min(1).max(40), name: z.string().min(1).max(120),
  kind: z.enum(["hall", "room", "outdoor_area", "existing_hall"]),
  L: dim, W: dim, ceiling: z.number().positive().max(100).nullish(), area_m2: z.number().positive().max(5_000_000).nullish(),
  outline: z.array(z.tuple([z.number().min(0).max(2000), z.number().min(0).max(2000)])).min(3).max(64).nullish(),
  setting: z.enum(["indoor", "outdoor", "unknown"]),
  buildings: z.array(z.tuple([z.number().positive().max(2000), z.number().positive().max(2000)])).max(6).nullish(),
  surface: z.string().max(300).optional(), water: z.boolean().nullish(),
  stand_sides: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  stands: z.string().max(300).optional(), obstacles: z.string().max(500).optional(),
  field_provenance: z.record(z.string(), provenance).optional(),
});
export const siteCardSchema = z.object({
  project: z.object({
    type: z.enum(["existing_hall", "conversion", "renovation", "new_build", "outdoor"]),
    name: z.string().max(200).optional(), municipality: z.string().max(100).optional(), owner: z.string().max(100).optional(),
    permanent_installations_allowed: z.enum(["yes", "unknown", "no"]),
    location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).optional(),
    free_text: z.string().max(5000).optional(),
  }),
  zones: z.array(zoneSchema).min(1).max(12),
  shared_support: z.array(z.string().max(300)).max(40),
  missing: z.array(z.string().max(300)).max(60),
  conflicts: z.array(z.object({ field: z.string(), candidates: z.array(z.object({ value: z.string(), source: z.string() })), resolved: z.boolean().optional() })).max(60),
  notes: z.array(z.string().max(600)).max(60),
});

export const optionsSchema = z.object({
  permanentAllowed: z.enum(["yes", "unknown", "no"]),
  format: z.record(z.string(), z.string()),
  enabledSports: z.array(z.string()),
  slotCount: z.number().int().min(1).max(7),
  counts: z.record(z.string(), z.number().int().min(0).max(50)).optional(),
  fillRest: z.enum(["max", "one"]).optional(),
});

/* ---- LLM output schemas (structured outputs: every key required, no extras) ---- */
const cited = z.object({ text: z.string(), record_ids: z.array(z.string()) });
export const explainSchema = z.object({
  suggestions: z.array(z.object({
    rank: z.number(), sports: z.array(z.string()), headline: z.string(),
    why_fits: z.array(cited), conflicts_and_missing: z.array(cited),
    verify: z.array(z.object({ text: z.string(), record_ids: z.array(z.string()), ask: z.string() })),
    schedule_note: z.string(), confidence: z.enum(["low", "medium"]),
  })),
  site_questions: z.array(z.object({ question: z.string(), why_it_matters: z.string(), could_change: z.array(z.string()) })),
});

export const judgementSchema = z.object({
  checks: z.array(z.object({
    recordId: z.string(), status: z.enum(["pass", "fail", "unknown", "not_applicable"]), reason: z.string(), siteField: z.string(),
  })),
});

/** Values come back as strings so that one flat shape covers every field; merge.ts parses them. */
export const DRAFT_FIELDS = ["L", "W", "ceiling", "area_m2", "outline", "setting", "surface", "water", "stand_sides", "stands", "obstacles"] as const;
export type DraftField = (typeof DRAFT_FIELDS)[number];
export const draftSchema = z.object({
  project_name: z.string().nullable(),
  municipality: z.string().nullable(),
  zones: z.array(z.object({
    name: z.string(),
    kind: z.enum(["hall", "room", "outdoor_area"]),
    fields: z.array(z.object({
      field: z.enum(DRAFT_FIELDS), value: z.string(), unit: z.string().nullable(), source: z.string(),
      file: z.string().nullable(), page: z.number().nullable(),
      confidence: z.enum(["high", "medium", "low"]), evidence_quote: z.string().nullable(),
    })),
  })),
  shared_support: z.array(z.string()),
  conflicts: z.array(z.object({ field: z.string(), candidates: z.array(z.object({ value: z.string(), source: z.string() })) })),
  missing: z.array(z.string()),
  notes: z.array(z.string()),
});
export type ExtractionDraft = z.infer<typeof draftSchema>;
export const triageSchema = z.object({ pages: z.array(z.number()) });
