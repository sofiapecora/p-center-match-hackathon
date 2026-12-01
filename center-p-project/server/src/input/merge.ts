import { normalizeOutline, polygonArea, type Confidence, type DraftField, type ExtractionDraft, type FieldConflict, type Pt, type SiteCard, type Zone } from "../../../shared/src/index.ts";

export interface DraftPart {
  draft: ExtractionDraft;
  /** For a PDF chunk: attached position -> original page number. */
  pages?: number[];
  file?: string;
  /** Text of original pages, used to verify quotes. */
  pageText?: Map<number, string>;
}

const CONFIDENCE: Record<Confidence, number> = { high: 3, medium: 2, low: 1 };
const NUMERIC = new Set<DraftField>(["L", "W", "ceiling", "area_m2"]);

/** "0,0; 40,0; 40,10; ..." -> corner points in metres, moved to start at 0,0. Null unless it is a real polygon. */
export function parseOutline(raw: string): Pt[] | null {
  const pts = raw.split(/[;\n]+/).map((p) => p.match(/-?\d+(?:\.\d+)?/g)?.map(Number)).filter((p): p is number[] => !!p && p.length >= 2).map((p) => [p[0]!, p[1]!] as Pt);
  if (pts.length < 3 || pts.length > 64 || pts.some(([x, y]) => Math.abs(x) > 2000 || Math.abs(y) > 2000)) return null;
  const n = normalizeOutline(pts);
  return polygonArea(n.outline) > 0 ? n.outline : null;
}

export function parseValue(field: DraftField, raw: string): number | string | boolean | Pt[] | null {
  const text = raw.trim();
  if (!text || /^(unknown|null|n\/a|\?)$/i.test(text)) return null;
  if (field === "outline") return parseOutline(text);
  if (NUMERIC.has(field)) {
    const m = /\d+(?:\.\d+)?/.exec(text.replace(/(\d)[    ](?=\d{3}\b)/g, "$1").replace(/(\d),(\d)/g, "$1.$2"));
    const n = m ? Number(m[0]) : NaN;
    return n > 0 ? n : null;
  }
  if (field === "setting") return /^(indoor|inomhus)/i.test(text) ? "indoor" : /^(outdoor|utomhus)/i.test(text) ? "outdoor" : null;
  if (field === "water") return /^(true|yes|ja)$/i.test(text) ? true : /^(false|no|nej)$/i.test(text) ? false : null;
  if (field === "stand_sides") return /^[012]$/.test(text) ? Number(text) : null;
  return text.slice(0, 300);
}

const squash = (s: string) => s.replace(/(\w)-\s*\n\s*(\w)/g, "$1$2").replace(/[\s   ­]+/g, "").toLowerCase();
/** The same check the team's Python ingestion used: a quote must really be on its page. */
export const quoteOnPage = (quote: string, pageText: string) => !!quote.trim() && squash(pageText).includes(squash(quote));

interface Candidate { value: number | string | boolean | Pt[]; confidence: Confidence; source: string; quote?: string }

/** "Hall B" -> "B", otherwise "Z<n>". Ids stay unique within one card. */
export function zoneId(name: string, index: number, used: Set<string>): string {
  const short = /\b(?:hall|room|sal|lokal)\s+([A-Z0-9]{1,3})\b/i.exec(name)?.[1]?.toUpperCase();
  let id = short && !used.has(short) ? short : `Z${index + 1}`;
  for (let n = index + 2; used.has(id); n++) id = `Z${n}`;
  used.add(id);
  return id;
}

const zoneKey = (name: string) => name.toLowerCase().replace(/[^a-zåäö0-9]+/g, "");

export function mergeDrafts(parts: DraftPart[], base: SiteCard["project"]): SiteCard {
  const zones = new Map<string, { name: string; kind: Zone["kind"]; fields: Map<DraftField, Candidate[]> }>();
  const notes = new Set<string>(), missing = new Set<string>(), support = new Set<string>();
  const conflicts: FieldConflict[] = [];
  let name: string | null = null, municipality: string | null = null;

  for (const { draft, pages, file, pageText } of parts) {
    name ??= draft.project_name;
    municipality ??= draft.municipality;
    draft.notes.forEach((n) => notes.add(n.slice(0, 600)));
    draft.missing.forEach((m) => missing.add(m.slice(0, 300)));
    draft.shared_support.forEach((s) => support.add(s.slice(0, 300)));
    conflicts.push(...draft.conflicts);
    for (const z of draft.zones) {
      const key = zoneKey(z.name);
      const entry = zones.get(key) ?? { name: z.name, kind: z.kind, fields: new Map() };
      zones.set(key, entry);
      for (const f of z.fields) {
        const value = parseValue(f.field, f.value);
        if (value === null) continue;
        const original = f.page && pages ? pages[f.page - 1] : f.page ?? undefined;
        const fileName = file ?? f.file ?? undefined;
        let source = original ? `page ${original}${fileName ? ` of ${fileName}` : ""}` : f.source;
        if (/estimated/i.test(f.source)) source = `estimated from drawing${original ? `, ${source}` : ""}`;
        let confidence = f.confidence;
        const text = original ? pageText?.get(original) : undefined;
        if (f.evidence_quote && text && text.trim().length >= 80 && !quoteOnPage(f.evidence_quote, text)) {
          confidence = "low";
          source = `${source} (quote not found in the page text)`;
        }
        entry.fields.set(f.field, [...(entry.fields.get(f.field) ?? []), { value, confidence, source, quote: f.evidence_quote ?? undefined }]);
      }
    }
  }

  const used = new Set<string>();
  const merged: Zone[] = [...zones.values()].slice(0, 12).map((entry, index) => {
    const id = zoneId(entry.name, index, used);
    const zone: Zone = { id, name: entry.name.slice(0, 120), kind: entry.kind, setting: entry.kind === "outdoor_area" ? "outdoor" : "unknown", stand_sides: 0, field_provenance: {} };
    for (const [field, list] of entry.fields) {
      list.sort((a, b) => CONFIDENCE[b.confidence] - CONFIDENCE[a.confidence]);
      const best = list[0]!;
      const rivals = list.filter((c) => c.confidence !== "low");
      const different = new Set(rivals.map((c) => String(c.value).toLowerCase()));
      const textual = field === "surface" || field === "stands" || field === "obstacles" || field === "outline";
      if (different.size > 1 && !textual) {
        // Two trustworthy sources disagree: leave the field empty for the user to choose.
        conflicts.push({ field: `${zone.id}.${field}`, candidates: [...new Map(rivals.map((c) => [String(c.value), { value: String(c.value), source: c.source }])).values()] });
        zone.field_provenance![field] = { source: "sources disagree", confidence: "low", confirmed: false };
        continue;
      }
      (zone as unknown as Record<string, unknown>)[field] = best.value;
      zone.field_provenance![field] = { source: best.source, confidence: best.confidence, confirmed: false, evidence_quote: best.quote };
    }
    // An outline also gives the outer length and width when the sources did not state them.
    if (zone.outline) {
      const n = normalizeOutline(zone.outline);
      const p = zone.field_provenance!.outline!;
      for (const [k, v] of [["L", n.L], ["W", n.W]] as const) if (zone[k] == null) { zone[k] = v; zone.field_provenance![k] = { ...p, source: `${p.source} (from the outline)` }; }
    }
    return zone;
  });
  if (!merged.length) {
    merged.push({ id: "Z1", name: "Site", kind: "hall", setting: "unknown", stand_sides: 0, field_provenance: {} });
    notes.add("No hall, room or area with sport-relevant facts was found.");
  }
  return {
    project: { ...base, name: base.name || name?.slice(0, 200) || undefined, municipality: base.municipality || municipality?.slice(0, 100) || undefined },
    zones: merged, shared_support: [...support].slice(0, 40), missing: [...missing].slice(0, 60), conflicts: conflicts.slice(0, 60), notes: [...notes].slice(0, 60),
  };
}
