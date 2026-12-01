import type { Provenance, SiteCard, Zone } from "./types.ts";

const FIELDS = ["L", "W", "ceiling", "setting", "surface", "water", "stand_sides", "stands", "obstacles"] as const;

/** Converts the hand-written sample card (samples/site_card_fyrishov.json) to the current SiteCard shape. */
export function fromSample(raw: any): SiteCard {
  const zones: Zone[] = raw.zones.map((z: any) => {
    const source = z.provenance ?? "stated on fact sheet";
    const field_provenance: Record<string, Provenance> = {};
    for (const f of FIELDS) if (z[f] !== undefined) field_provenance[f] = { source, confidence: "high", confirmed: true };
    return {
      id: z.id, name: z.name, kind: z.kind, L: z.L, W: z.W, ceiling: z.ceiling, setting: z.setting, surface: z.surface,
      water: z.water, stand_sides: z.stand_sides, stands: z.stands, obstacles: z.obstacles, field_provenance,
    };
  });
  return {
    project: {
      type: "existing_hall", name: raw.project.name, municipality: "Uppsala",
      permanent_installations_allowed: raw.project.permanent_installations_allowed,
      location: raw.project.location ? { lat: raw.project.location.lat, lng: raw.project.location.lng } : undefined,
    },
    zones,
    shared_support: raw.shared_support ?? [],
    missing: raw.not_read_from_plan ?? [],
    conflicts: [],
    notes: raw.project.status ? [raw.project.status] : [],
  };
}

export const emptyZone = (n: number): Zone => ({
  id: `Z${n}`, name: n === 1 ? "Hall 1" : `Room ${n}`, kind: "hall", L: null, W: null, ceiling: null, setting: "indoor", surface: "", water: null, stand_sides: 0,
});

const NUM = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
/** "59.86, 17.64", a full Google Maps link or an OpenStreetMap link -> coordinates. No network calls. (Ported from the team's Python parser.) */
export function parseLocation(raw: string): { lat: number; lng: number } | null {
  const text = (() => { try { return decodeURIComponent(raw.trim()); } catch { return raw.trim(); } })();
  const isUrl = /^https?:\/\//i.test(text);
  const patterns = isUrl
    ? [`!3d${NUM}!4d${NUM}`, `mlat=${NUM}&mlon=${NUM}`, `#map=\\d+/${NUM}/${NUM}`, `@${NUM},${NUM}`, `[?&](?:q|query|ll|destination|center)=${NUM}[,+ ]+${NUM}`]
    : [`^${NUM}\\s*[,; ]\\s*${NUM}$`];
  for (const p of patterns) {
    const m = new RegExp(p).exec(text);
    if (!m) continue;
    const lat = Number(m[1]), lng = Number(m[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
  }
  return null;
}
