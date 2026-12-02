/*
 * Buildings planned on an area ("we will put a 40 x 20 m building here"). They are not matched
 * against the sports: they are placed first, drawn in the plan, and the floor they take (plus a
 * little clearance) is no longer free for sports.
 *
 * Placement: each building, largest first, is tried at the corners, the middle of each side, the
 * centre, and next to the buildings already placed, in both orientations. The position that leaves
 * the largest free rectangle for sports wins (ties keep the earlier candidate, so corners and sides
 * before the centre). A building that does not fit anywhere is shrunk to the largest free rectangle:
 * one larger than the whole area becomes the whole area.
 */
import type { PlacedBuilding, SiteCard, Zone } from "./types.ts";
import { CELL, block, freeAt, largestFreeRect, outlineOf, rasterize, type Mask, type Pt } from "./shape.ts";

/** Space kept between two buildings. */
export const BUILDING_GAP = 6;
/** Space kept between a building and the sports around it. */
export const BUILDING_CLEAR = 3;
/** Most buildings on one area. */
export const MAX_BUILDINGS = 6;
/** Areas above this use a 1 m grid instead of 0.5 m: four times fewer cells to search. */
export const LARGE_M2 = 3000;

export const hasBuildings = (z: Pick<Zone, "buildings">) => !!z.buildings?.length;
/** A plain rectangle with nothing on it: the fast paths for tiling and columns apply. */
export const plainRect = (z: Zone) => !outlineOf(z) && !hasBuildings(z);

export interface Floor {
  /** Free floor for sports: inside the outline, not under a building or its clearance. */
  mask: Mask;
  buildings: PlacedBuilding[];
  /** Square metres taken by the buildings and their clearance. */
  blocked: number;
}

const cache = new Map<string, Floor>();

/** The zone's floor for sports, with its buildings placed. Cached by size, outline and buildings. */
export function zoneFloor(z: Zone): Floor {
  const key = JSON.stringify([z.L, z.W, z.outline ?? null, z.buildings ?? null]);
  const hit = cache.get(key);
  if (hit) return hit;
  const L = z.L!, W = z.W!;
  const outline: Pt[] = outlineOf(z) ?? [[0, 0], [L, 0], [L, W], [0, W]];
  const base = rasterize(outline, L * W > LARGE_M2 ? 1 : CELL);
  const { buildings, clear } = placeBuildings(base, L, W, z.buildings ?? []);
  const free = base.free.slice();
  let blocked = 0;
  for (let k = 0; k < free.length; k++) if (free[k] && clear[k]) { free[k] = 0; blocked++; }
  const floor = { mask: { ...base, free }, buildings, blocked: blocked * base.cell * base.cell };
  if (cache.size > 64) cache.delete(cache.keys().next().value!);
  cache.set(key, floor);
  return floor;
}

function placeBuildings(m: Mask, L: number, W: number, asked: [number, number][]): { buildings: PlacedBuilding[]; clear: Uint8Array } {
  const apart = new Uint8Array(m.nx * m.ny);   // buildings and BUILDING_GAP: no other building here
  const clear = new Uint8Array(m.nx * m.ny);   // buildings and BUILDING_CLEAR: no sport here
  const c = m.cell;
  const snap = (v: number) => Math.max(0, Math.floor(v / c + 1e-9) * c);
  const valid = asked.filter(([a, b]) => a > 0 && b > 0).slice(0, MAX_BUILDINGS);
  // One row through the middle of the area, along its longer side; each building's long side along the row.
  const alongX = L >= W;
  const sizes = valid.map(([a, b]) => { const long = Math.max(a, b), short = Math.min(a, b); return alongX ? [long, short] : [short, long]; }) as [number, number][];
  const rowLength = sizes.reduce((n, [l, w]) => n + (alongX ? l : w), 0) + BUILDING_GAP * Math.max(0, sizes.length - 1);
  let at = ((alongX ? L : W) - rowLength) / 2;
  const row = sizes.map(([l, w]) => {
    const box = alongX ? { x: snap(at), y: snap((W - w) / 2), l, w } : { x: snap((L - l) / 2), y: snap(at), l, w };
    at += (alongX ? l : w) + BUILDING_GAP;
    return box;
  });
  const out: PlacedBuilding[] = [];
  valid.forEach((d, i) => {
    let box: { x: number; y: number; l: number; w: number } | null = row[i]!;
    if (!freeAt(m, box.x, box.y, box.l, box.w, apart)) {
      // Too large for the middle (or the outline): as large as the largest free rectangle allows.
      const r = largestFreeRect(m, apart);
      if (!r) return;
      const fit = (l: number, w: number) => ({ l: Math.min(l, r.l), w: Math.min(w, r.w) });
      const a = fit(d[0], d[1]), b = fit(d[1], d[0]);
      const size = a.l * a.w >= b.l * b.w ? a : b;
      box = { x: snap(r.x + (r.l - size.l) / 2), y: snap(r.y + (r.w - size.w) / 2), ...size };
    }
    block(m, apart, box.x, box.y, box.l, box.w, BUILDING_GAP);
    block(m, clear, box.x, box.y, box.l, box.w, BUILDING_CLEAR);
    out.push({ ...box, asked: d });
  });
  return { buildings: out, clear };
}

/* ---------- reading buildings from the user's description ---------- */

/** Every "a x b" size in a short list typed by the user ("40 x 20, 30x15 m"); no building word needed. */
export function parseSizes(text: string): [number, number][] {
  return [...text.toLocaleLowerCase("sv").matchAll(DIMENSION)]
    .map((d) => [Number(d[1]!.replace(",", ".")), Number(d[2]!.replace(",", "."))] as [number, number])
    .filter(([a, b]) => a > 0 && b > 0 && a <= 2000 && b <= 2000)
    .slice(0, MAX_BUILDINGS);
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, a: 1, an: 1, en: 1, ett: 1, two: 2, "två": 2, three: 3, tre: 3, four: 4, fyra: 4, five: 5, fem: 5, six: 6, sex: 6,
};
// "building", "byggnad", "clubhouse", "hus"… but not "built" / "byggd" (an existing hall's age).
const BUILDING_WORD = /^(?:buildings?|byggnad\w*|(?:club|field|storage)?houses?|(?:klubb|förråds)?hus(?:et|en)?|klubbstuga\w*|pavilions?|paviljong\w*)$/u;
const DIMENSION = /(\d+(?:[.,]\d+)?)\s*(?:m|meter|metres?|meters)?\s*(?:x|×|\*|by|gånger)\s*(\d+(?:[.,]\d+)?)/giu;
const NEAR_CHARS = 80;

/**
 * Buildings named in the user's text, as length × width in metres:
 * "we will make a building of 40x20" -> [[40, 20]], "två byggnader på 30 x 15 m" -> [[30, 15], [30, 15]].
 * A size counts only when a building word is in the same sentence, the nearest one to it.
 */
export function wishedBuildings(text: string | undefined): [number, number][] {
  return readSiteText(text).buildings;
}

// Words that name the whole site: "outside/full area: 300x200", "hela området 300 x 200", "the field is 120 by 80".
const AREA_WORD = /^(?:areas?|site|field|plot|ground|land|outside|outdoor|full|whole|total|omr[åa]de\w*|yta\w*|tomt\w*|f[äa]lt\w*|mark\w*|utomhus\w*|hela)$/u;
const OUTSIDE_WORD = /\b(?:outside|outdoor|field|plot|ground|land|utomhus|utom|tomt|fält|mark)\b/iu;

/**
 * The site as the user describes it: the buildings (see wishedBuildings), and the size of the whole area
 * when one is given next to an area word ("outside/full area: 300x200"). A size taken by a building is
 * never the area. No model call.
 */
export function readSiteText(text: string | undefined): { buildings: [number, number][]; area: [number, number] | null; outside: boolean } {
  const empty = { buildings: [] as [number, number][], area: null, outside: false };
  if (!text?.trim()) return empty;
  const out: [number, number][] = [];
  let area: [number, number] | null = null;
  // Sentences; a full stop between digits (12.5) does not end one.
  for (const sentence of text.split(/(?<!\d)[.!?;]+|[.!?;]+(?!\d)|\n+/u)) {
    const lower = sentence.toLocaleLowerCase("sv");
    const tokens = [...lower.matchAll(/[\p{L}\p{N}]+/gu)].map((t) => ({ word: t[0], at: t.index! }));
    const words = tokens.map((t, k) => ({ ...t, k })).filter((t) => BUILDING_WORD.test(t.word));
    const dims = [...lower.matchAll(DIMENSION)].map((d) => ({ at: d.index!, size: [Number(d[1]!.replace(",", ".")), Number(d[2]!.replace(",", "."))] as [number, number], used: false }))
      .filter((d) => d.size[0] > 0 && d.size[1] > 0);
    for (const w of words) {
      const before = tokens.slice(Math.max(0, w.k - 2), w.k).map((t) => t.word);
      const count = before.map((t) => NUMBER_WORDS[t] ?? (/^\d$/.test(t) ? Number(t) : undefined)).find((n) => n !== undefined) ?? 1;
      // The size written after the building word ("building inside the area: 50x30") before one in front of it
      // ("a 50 x 30 m building"): in "full area 300x200, building 50x30" the nearer size is the area's.
      const free = dims.filter((d) => !d.used && Math.abs(d.at - w.at) <= NEAR_CHARS)
        .sort((p, q) => Number(p.at < w.at) - Number(q.at < w.at) || Math.abs(p.at - w.at) - Math.abs(q.at - w.at));
      if (!free.length) continue;
      // "two buildings of 30x15 and 20x10": one size each; "two buildings of 30x15": the same size twice.
      const after = free.filter((d) => d.at > w.at).sort((p, q) => p.at - q.at);
      const sizes = count > 1 && after.length >= count ? after.slice(0, count) : [free[0]!];
      for (const d of sizes) d.used = true;
      for (let n = 0; n < (sizes.length > 1 ? 1 : count); n++) for (const d of sizes) out.push(d.size);
    }
    // The area: the first size not taken by a building with an area word shortly before it.
    if (!area) {
      const d = dims.find((x) => !x.used && tokens.some((t) => AREA_WORD.test(t.word) && t.at < x.at && x.at - t.at <= 40));
      if (d) area = d.size;
    }
  }
  return { buildings: out.slice(0, MAX_BUILDINGS), area, outside: OUTSIDE_WORD.test(text) };
}

const isOutdoorZone = (z: Zone) => z.kind === "outdoor_area" || z.setting === "outdoor";
const near = (a: number, b: number) => Math.abs(a - b) <= 1;

/** A space that is really one of the planned buildings: named like a building, or the same size as one. */
function looksLikeBuilding(z: Zone, asked: [number, number][]): boolean {
  if (isOutdoorZone(z)) return false;
  const named = [...z.name.toLocaleLowerCase("sv").matchAll(/[\p{L}\p{N}]+/gu)].some((w) => BUILDING_WORD.test(w[0]) || /building|byggnad|clubhouse|klubbhus/u.test(w[0]));
  const sized = !!z.L && !!z.W && asked.some(([a, b]) => (near(z.L!, a) && near(z.W!, b)) || (near(z.L!, b) && near(z.W!, a)));
  return named || sized;
}

/**
 * Buildings named in the description are placeholders inside the main area, never spaces of their own:
 * the main area is the largest space, the whole site, and is treated as the outside area; a space the
 * reader made for a building is removed; the area gets the building list. A "building" as large as the
 * main area is that area itself ("a warehouse, 40 x 20 m"), not a placeholder.
 * Only once: when an area already has a building list, that list (edited under Your site) counts.
 */
export function withWishedBuildings(card: SiteCard): SiteCard {
  if (card.zones.some((z) => z.buildings !== undefined)) return card;
  const sized = card.zones.filter((z) => z.L && z.W).sort((a, b) => b.L! * b.W! - a.L! * a.W! || Number(isOutdoorZone(b)) - Number(isOutdoorZone(a)));
  const found = sized[0] ?? card.zones[0];
  const site = readSiteText(card.project.free_text);
  if (!found || (!site.buildings.length && !site.area)) return card;
  // The size the user gave for the whole area is the baseline, whatever the reader made of it.
  const typed = { source: "typed by user", confidence: "high" as const, confirmed: true };
  const main: Zone = site.area
    ? { ...found, L: site.area[0], W: site.area[1], area_m2: null, outline: null, field_provenance: { ...found.field_provenance, L: typed, W: typed } }
    : found;
  const same = ([a, b]: [number, number]) => !!main.L && !!main.W && ((near(a, main.L) && near(b, main.W)) || (near(a, main.W) && near(b, main.L)));
  // "An additional / new / planned building": a placeholder even when its size is the only size in the text.
  // Then the reader made the site from the building's size; the full area's size is not known yet.
  const placeholder = /\b(additional|extra|new|planned|placeholder|future|inside|within|add|adding|build|make|will|ytterligare|ny|nya|planerad\w*|framtida|inuti|innanför|bygga|bygger|lägga till)\b/iu.test(card.project.free_text ?? "");
  const asked = placeholder ? site.buildings : site.buildings.filter((d) => !same(d));
  const sizeUnknown = !site.area && asked.some(same) && sized.length <= 1;
  const outside = asked.length > 0 || site.outside;
  const zones = card.zones.filter((z) => z === found || !looksLikeBuilding(z, asked));
  const area: Zone = {
    ...main, buildings: asked,                                   // [] also marks the description as applied
    ...(outside ? { kind: "outdoor_area" as const, setting: "outdoor" as const } : {}),
    ...(sizeUnknown ? { L: null, W: null, area_m2: null, outline: null } : {}),
  };
  return {
    ...card,
    ...(outside ? { project: { ...card.project, type: "outdoor" as const } } : {}),   // the full area is the outside site
    zones: zones.map((z) => (z === found ? area : z)),
    ...(sizeUnknown ? { missing: [...card.missing, "Length and width of the full area (the description only gives the size of the building)"] } : {}),
  };
}
