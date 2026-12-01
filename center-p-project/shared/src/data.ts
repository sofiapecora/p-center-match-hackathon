import { z } from "zod";
import type { EngineConfig, EngineData, Pair, Rec, SourceConflict, Sport, Variant } from "./types.ts";

const gate = z.looseObject({
  site_field: z.enum(["ceiling_height_m", "setting", "clear_rectangle_m", "usable_area_m2", "max_clear_length_m", "water_access"]),
  op: z.enum([">=", "==", "fits", "threshold_unknown"]),
  strength: z.enum(["hard", "soft", "unknown"]),
  applies_if: z.looseObject({ setting: z.string().optional() }).nullish(),
  alternative_group: z.string().optional(),
});
const record = z.looseObject({
  id: z.string().regex(/^[A-Z]{2,3}-[A-Za-z0-9-]+$/), sport: z.string(), discipline: z.string(), format: z.string(),
  criterion: z.string(), label: z.string(), value: z.unknown(),
  importance: z.enum(["mandatory", "preferred", "not_assessed"]),
  evidence: z.enum(["federation_verified", "preliminary", "missing"]),
  use: z.enum(["gate", "reason", "context"]),
  gate: gate.nullable(), conditions: z.string().nullable(), source_url: z.string().nullable(),
  related_record_ids: z.array(z.string()).optional(),
});

export interface RawFiles { requirements: any; layout: any; config: any }

/** Returns a list of problems. An empty list means the data files are consistent. */
export function validateData({ requirements, layout, config }: RawFiles): string[] {
  const problems: string[] = [];
  if (!Array.isArray(requirements?.records)) return ["requirements file has no records array"];
  const ids = new Set<string>();
  for (const r of requirements.records) {
    const parsed = record.safeParse(r);
    if (!parsed.success) problems.push(`${r?.id ?? "?"}: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
    if (ids.has(r.id)) problems.push(`duplicate record id ${r.id}`);
    ids.add(r.id);
    if (r.use === "gate" && !r.gate) problems.push(`${r.id}: use=gate but no gate object`);
    if (!requirements.sports?.[r.sport]) problems.push(`${r.id}: unknown sport ${r.sport}`);
  }
  const ref = (where: string, list: string[] | undefined) => {
    for (const id of list ?? []) if (!ids.has(id)) problems.push(`${where}: unknown record id ${id}`);
  };
  for (const r of requirements.records) ref(`${r.id}.related_record_ids`, r.related_record_ids);
  for (const [code, list] of Object.entries<Variant[]>(layout?.variants ?? {})) {
    if (!requirements.sports?.[code]) problems.push(`variants: sport ${code} missing from requirements.sports`);
    else if (!requirements.sports[code].federation?.contact_person) problems.push(`sport ${code}: federation contact missing`);
    for (const v of list) {
      if (!Array.isArray(v.rect_m) || v.rect_m.length !== 2) problems.push(`variant ${v.key}: rect_m must be [length, width]`);
      ref(`variant ${v.key}.checks`, v.checks);
      ref(`variant ${v.key}.basis`, v.basis);
      for (const item of v.verify) ref(`variant ${v.key}.verify`, item.ids);
      if (v.floor_rule && !config?.floor_rules?.[v.floor_rule]) problems.push(`variant ${v.key}: unknown floor_rule ${v.floor_rule}`);
    }
  }
  const codes = Object.keys(layout?.variants ?? {});
  for (let i = 0; i < codes.length; i++)
    for (let j = i + 1; j < codes.length; j++)
      if (!layout.pairs[`${codes[i]}-${codes[j]}`] && !layout.pairs[`${codes[j]}-${codes[i]}`]) problems.push(`pairs: no relation for ${codes[i]} and ${codes[j]}`);
  for (const [key, p] of Object.entries<Pair>(layout?.pairs ?? {})) {
    if (!["side_by_side", "time_share", "separate_rooms"].includes(p.relation)) problems.push(`pair ${key}: bad relation`);
    ref(`pair ${key}`, p.ids);
  }
  for (const [name, rule] of Object.entries<{ record_ids: string[] }>(config?.floor_rules ?? {})) ref(`floor_rule ${name}`, rule.record_ids);
  return problems;
}

export function buildEngineData({ requirements, layout, config }: RawFiles): EngineData {
  return {
    version: requirements._meta.version,
    records: requirements.records as Rec[],
    sports: requirements.sports as Record<string, Sport>,
    variants: layout.variants as Record<string, Variant[]>,
    pairs: layout.pairs as Record<string, Pair>,
    config: config as EngineConfig,
    conflicts: (requirements.conflicts ?? []) as SourceConflict[],
  };
}
