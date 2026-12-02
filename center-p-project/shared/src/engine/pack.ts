import { RANK, type HallPlan, type Piece, type Plan, type Section, type Verdict, type Zone } from "../types.ts";
import { fits, zoneArea } from "./gates.ts";
import { block, eachSpot, outlineOf, spots, type Mask } from "../shape.ts";
import { hasBuildings, zoneFloor } from "../buildings.ts";
import { pairOf, variantOf, type Ctx } from "./context.ts";
import { CLUSTER_GAP, UNIT_SPACE, addUnits, capacity, fillHall, sectionGroups, unitCap, type FillRules, type UnitCount } from "./fill.ts";

/** Most units of a sport, from the size of its footprint (fill.ts). */
export const capOf = (ctx: Pick<Ctx, "options" | "data">, c: string): number => unitCap(variantOf(ctx, c).rect_m);

/** Units to place for a sport: the number asked for (within its limit), Infinity for "as many as fit" (0 or default),
 *  or 1 for a sport without a number once the user works with given numbers (`fillRest: "one"`). */
export const wanted = (ctx: Pick<Ctx, "options" | "data">, c: string): number => {
  const n = ctx.options.counts?.[c];
  if (n === undefined) return ctx.options.fillRest === "one" ? 1 : Infinity;
  return n > 0 ? Math.min(n, capOf(ctx, c)) : Infinity;
};

/*
 * Dividing a space. The pair table says which sports may share a floor at the same time
 * (side_by_side), on different evenings (time_share), or only in separate rooms. A large space
 * (every outdoor area, and indoor spaces of DIVIDE_MIN_M2 or more) can be divided: sports that may
 * not share a floor then get their own section, with a partition wall indoors (PARTITION_M between
 * their units) or a narrow buffer strip outdoors (BUFFER_M). Division is a second pass: it is only used
 * when the plain packing leaves sports out, and sports still prefer an evening of their own.
 */
export const DIVIDE_MIN_M2 = 1000;
export const PARTITION_M = 3;
export const BUFFER_M = 5;
/** Space between units of the same sport on open ground (indoors UNIT_SPACE). */
export const OPEN_UNIT_SPACE = 2;
const isOutdoor = (z: Zone) => z.setting === "outdoor" || z.kind === "outdoor_area";
export const divisible = (z: Zone): boolean => isOutdoor(z) || (zoneArea(z) ?? 0) >= DIVIDE_MIN_M2;

interface Mix {
  /** The space is divided into sections in this plan. */
  divided: boolean;
  /** a and b may be on this floor at the same time. */
  together(a: string, b: string): boolean;
  /** a and b may use this space, at the same time or on different evenings. */
  sameRoom(a: string, b: string): boolean;
  /** a and b need a section boundary between them (only in a divided space). */
  split(a: string, b: string): boolean;
  /** Minimum edge distance between units of a and b in the same layer. */
  apart(a: string, b: string): number;
  /** Extra space between units of the same sport (more on open ground). */
  unitSpace: number;
}

function mixFor(ctx: Ctx, z: Zone, divide: boolean): Mix {
  const gap = ctx.data.config.gap_m;
  const divided = divide && divisible(z);
  const relations = new Map<string, string>();
  const relation = (a: string, b: string) => {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    let r = relations.get(key);
    if (r === undefined) relations.set(key, (r = pairOf(ctx.data, a, b).relation));
    return r;
  };
  const side = (a: string, b: string) => a === b || relation(a, b) === "side_by_side";
  const wall = isOutdoor(z) ? BUFFER_M : PARTITION_M;
  const unitSpace = isOutdoor(z) ? OPEN_UNIT_SPACE : UNIT_SPACE;
  return {
    divided, unitSpace,
    together: (a, b) => side(a, b) || divided,
    sameRoom: (a, b) => side(a, b) || relation(a, b) === "time_share" || divided,
    split: (a, b) => divided && !side(a, b),
    apart: (a, b) => (a === b ? gap + unitSpace : side(a, b) ? gap + CLUSTER_GAP : Math.max(wall, gap + CLUSTER_GAP)),
  };
}

/** Distance between the nearest edges of two boxes (0 when they touch or overlap). */
const edgeGap = (p: { x: number; y: number; l: number; w: number }, q: { x: number; y: number; l: number; w: number }) =>
  Math.hypot(Math.max(0, q.x - (p.x + p.l), p.x - (q.x + q.l)), Math.max(0, q.y - (p.y + p.w), p.y - (q.y + q.w)));

interface Hall {
  z: Zone; L: number; W: number; cols: { x: number; w: number; y: number }[]; fixed: Piece[]; slots: Piece[][]; xEnd: number;
  mix: Mix;
  /** Set for a non-rectangular space, a space with buildings, or a divided one: pieces are placed cell by cell
   *  on its free floor instead of in columns. */
  shape?: { mask: Mask; taken: Uint8Array };
}
type VerdictIn = (code: string, zoneId: string) => Verdict;
type Rect = readonly [number, number];

/** Zones that can be fitted: any room or outdoor area with a known length and width (outdoor areas as open ground). */
export const packable = (zones: Zone[]): Zone[] => zones.filter((z) => !!z.L && !!z.W);

function orders(n: number): number[][] {
  const idx = Array.from({ length: n }, (_, i) => i);
  const perms = (a: number[]): number[][] => (a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));
  if (n <= 5) return perms(idx);
  // With many rooms every permutation is too slow: try each rotation in both directions.
  return idx.flatMap((s) => { const r = [...idx.slice(s), ...idx.slice(0, s)]; return [r, [...r].reverse()]; });
}

function placeFixed(h: Hall, r: Rect, gap: number): Omit<Piece, "c"> | null {
  for (const col of h.cols) {
    for (const [l, w] of [[r[0], r[1]], [r[1], r[0]]] as const) {
      if (l <= col.w && col.y + gap + w <= h.W) {
        const p = { x: col.x, y: col.y + gap, l, w };
        col.y += gap + w;
        return p;
      }
    }
  }
  const x = h.xEnd ? h.xEnd + gap : 0;
  const opts = ([[r[0], r[1]], [r[1], r[0]]] as [number, number][]).filter(([l, w]) => w <= h.W && x + l <= h.L).sort((a, b) => a[0] - b[0]);
  if (!opts.length) return null;
  const [l, w] = opts[0]!;
  h.cols.push({ x, w: l, y: w });
  h.xEnd = x + l;
  return { x, y: 0, l, w };
}

/** Whether a rectangle fits in either orientation on the free floor of a shaped hall. */
const shapeFits = (h: Hall, r: Rect) => spots(h.shape!.mask, r[0], r[1], h.shape!.taken, true).length > 0 || spots(h.shape!.mask, r[1], r[0], h.shape!.taken, true).length > 0;

/** Far enough from the pieces in its layer that need a section boundary (a divided space only). */
function clearOf(h: Hall, c: string, layer: Piece[]): (p: { x: number; y: number; l: number; w: number }) => boolean {
  const walls = layer.filter((q) => h.mix.split(c, q.c)).map((q) => ({ q, d: h.mix.apart(c, q.c) - 1e-9 }));
  return walls.length ? (p) => walls.every(({ q, d }) => edgeGap(p, q) >= d) : () => true;
}

type Spot = { x: number; y: number; l: number; w: number };

/**
 * The free spot (either orientation) with the smallest key that passes `ok`, in one pass over the
 * floor without building a list: large areas have tens of thousands of spots. `ok` is only asked for
 * spots that would beat the best so far.
 */
function bestSpot(h: Hall, r: Rect, taken: Uint8Array, key: (x: number, y: number, l: number, w: number) => number, ok: (p: Spot) => boolean): Spot | null {
  let best: Spot | null = null, bestKey = Infinity;
  for (const [l, w] of (r[0] === r[1] ? [[r[0], r[1]]] : [[r[0], r[1]], [r[1], r[0]]]) as [number, number][]) {
    eachSpot(h.shape!.mask, l, w, taken, (x, y) => {
      const k = key(x, y, l, w);
      if (k < bestKey - 1e-9) { const p = { x, y, l, w }; if (ok(p)) { best = p; bestKey = k; } }
    });
  }
  return best;
}

/**
 * In a divided space a new sport starts in the most empty part of the floor: the spot whose centre is
 * farthest from everything already there (other sports and the planned buildings). Only every few metres
 * is scored, so large areas stay fast. Null when nothing is there yet.
 */
function emptiest(h: Hall, c: string, layer: Piece[]): ((x: number, y: number, l: number, w: number) => number) | null {
  if (!h.mix.divided) return null;
  const step = Math.max(h.shape!.mask.cell, 4);
  const onGrid = (x: number, y: number) => Math.abs(x / step - Math.round(x / step)) < 1e-6 && Math.abs(y / step - Math.round(y / step)) < 1e-6;
  // A sport that shares a section with one already there (side by side) starts right next to it.
  const partners = layer.filter((q) => q.c !== c && !h.mix.split(c, q.c));
  if (partners.length) return (x, y, l, w) => (onGrid(x, y) ? Math.min(...partners.map((q) => edgeGap({ x, y, l, w }, q))) : Infinity);
  const things = [...layer, ...(hasBuildings(h.z) ? zoneFloor(h.z).buildings : [])];
  if (!things.length) return null;
  return (x, y, l, w) => {
    if (!onGrid(x, y)) return Infinity;
    let near = Infinity;
    for (const q of things) near = Math.min(near, edgeGap({ x, y, l, w }, q));
    return -near;
  };
}

/** Fixed installations go to the first free place from the hall's west end, like the columns of a rectangle
 *  (in a divided space: the most empty part of the floor). */
function placeFixedShaped(h: Hall, r: Rect, gap: number, c: string): Omit<Piece, "c"> | null {
  // west first, then south: x dominates the key (spots are on a grid well under 1e6 cells wide)
  const best = bestSpot(h, r, h.shape!.taken, emptiest(h, c, h.fixed) ?? ((x, y) => x * 1e6 + y), clearOf(h, c, h.fixed));
  if (!best) return null;
  block(h.shape!.mask, h.shape!.taken, best.x, best.y, best.l, best.w, gap);
  return best;
}

/** A movable sport is centred as well as the outline allows (in a divided space: the most empty part of the floor). */
function placeMovableShaped(h: Hall, r: Rect, taken: Uint8Array, c: string, layer: Piece[]): Omit<Piece, "c"> | null {
  const cx = h.L / 2, cy = h.W / 2;
  return bestSpot(h, r, taken, emptiest(h, c, layer) ?? ((x, y, l, w) => (x + l / 2 - cx) ** 2 + (y + w / 2 - cy) ** 2), clearOf(h, c, layer));
}

/**
 * Where a movable sport would go in one time slot of a rectangular hall, without changing anything:
 * in a column already used in that slot if it fits beside what is there, otherwise in a new column after it.
 * Columns start after the fixed installations, so movable sports never overlap them.
 */
function slotSpot(h: Hall, cols: { x: number; w: number; y: number }[], r: Rect, gap: number): { col: number; x: number; y: number; l: number; w: number } | null {
  const turns = (r[0] === r[1] ? [[r[0], r[1]]] : [[r[0], r[1]], [r[1], r[0]]]) as [number, number][];
  for (let k = 0; k < cols.length; k++) {
    const col = cols[k]!;
    for (const [l, w] of turns) if (l <= col.w && col.y + gap + w <= h.W) return { col: k, x: col.x, y: col.y + gap, l, w };
  }
  const end = cols.length ? Math.max(...cols.map((c) => c.x + c.w)) : h.xEnd;
  const x = end ? end + gap : 0;
  const opts = turns.filter(([l, w]) => w <= h.W && x + l <= h.L).sort((a, b) => a[0] - b[0]);
  if (!opts.length) return null;
  const [l, w] = opts[0]!;
  return { col: -1, x, y: 0, l, w };
}

/** Centre each time slot's movable sports in the floor left free by the fixed installations, as one block. */
function centreSlots(h: Hall, gap: number) {
  if (h.shape) return;
  const start = h.xEnd ? h.xEnd + gap : 0;
  for (const pieces of h.slots) {
    if (!pieces.length) continue;
    const minX = Math.min(...pieces.map((p) => p.x)), maxX = Math.max(...pieces.map((p) => p.x + p.l));
    const dx = start + (h.L - start - (maxX - minX)) / 2 - minX;
    // Columns holding one sport are centred across the width as well.
    const byCol = new Map<number, Piece[]>();
    for (const p of pieces) byCol.set(p.x, [...(byCol.get(p.x) ?? []), p]);
    for (const col of byCol.values()) {
      const minY = Math.min(...col.map((p) => p.y)), maxY = Math.max(...col.map((p) => p.y + p.w));
      const dy = (h.W - (maxY - minY)) / 2 - minY;
      for (const p of col) p.y += dy;
    }
    for (const p of pieces) p.x += dx;
  }
}

const freeLength = (h: Hall, gap: number) => h.L - (h.xEnd ? h.xEnd + gap : 0);

function packOnce(ctx: Ctx, codes: string[], zones: Zone[], order: number[], verdictIn: VerdictIn, divide = false): { halls: Hall[]; unplaced: [string, string][] } {
  const gap = ctx.data.config.gap_m;
  const halls: Hall[] = zones.map((z) => {
    const mix = mixFor(ctx, z, divide);
    const shape = outlineOf(z) || hasBuildings(z) || mix.divided
      ? (() => { const mask = zoneFloor(z).mask; return { mask, taken: new Uint8Array(mask.nx * mask.ny) }; })() : undefined;
    return { z, L: z.L!, W: z.W!, cols: [], fixed: [], slots: Array.from({ length: ctx.options.slotCount }, () => [] as Piece[]), xEnd: 0, mix, shape };
  });
  const unplaced: [string, string][] = [];
  const area = (c: string) => variantOf(ctx, c).rect_m[0] * variantOf(ctx, c).rect_m[1];
  const permanent = codes.filter((c) => variantOf(ctx, c).permanent).sort((a, b) => area(b) - area(a));
  const movable = codes.filter((c) => !variantOf(ctx, c).permanent).sort((a, b) => area(b) - area(a));

  for (const c of permanent) {
    if (ctx.options.permanentAllowed === "no") { unplaced.push([c, "site does not allow permanent installations"]); continue; }
    let done = false;
    for (const h of order.map((i) => halls[i]!).sort((a, b) => b.fixed.length - a.fixed.length)) {
      if (verdictIn(c, h.z.id) === "NS") continue;
      if (h.fixed.some((p) => !h.mix.together(p.c, c))) continue;
      const p = h.shape ? placeFixedShaped(h, variantOf(ctx, c).rect_m, gap, c) : placeFixed(h, variantOf(ctx, c).rect_m, gap);
      if (p) { h.fixed.push({ c, ...p }); done = true; break; }
    }
    if (!done) unplaced.push([c, "no hall with room next to compatible sports"]);
  }

  // Per time slot: the columns used in a rectangular hall, or the floor taken in a shaped one.
  const slotCols = new Map<Hall, { x: number; w: number; y: number }[][]>(halls.map((h) => [h, h.slots.map(() => [])]));
  const slotTaken = new Map<Hall, Uint8Array[]>(halls.filter((h) => h.shape).map((h) => [h, h.slots.map(() => h.shape!.taken.slice())]));
  // Sports may share a room only as the pair rules allow: in the same slot only side by side, across slots time sharing too.
  // A divided space also takes sports that need separate rooms, each in its own section (Mix).
  for (const c of movable) {
    const rect = variantOf(ctx, c).rect_m;
    type Option = { h: Hall; s: number; spot: Omit<Piece, "c">; col: number; split: boolean };
    const options: Option[] = [];
    for (const h of halls) {
      if (verdictIn(c, h.z.id) === "NS") continue;
      if (!h.fixed.every((p) => h.mix.together(p.c, c))) continue;
      if (!h.slots.flat().every((p) => h.mix.sameRoom(p.c, c))) continue;
      h.slots.forEach((pieces, s) => {
        if (!pieces.every((p) => h.mix.together(p.c, c))) return;
        // Fixed installations are there every evening, so only the other evening sports decide which evening needs no partition.
        const split = pieces.some((p) => h.mix.split(c, p.c));
        if (h.shape) {
          const spot = placeMovableShaped(h, rect, slotTaken.get(h)![s]!, c, [...h.fixed, ...pieces]);
          if (spot) options.push({ h, s, spot, col: -1, split });
          return;
        }
        const spot = slotSpot(h, slotCols.get(h)![s]!, rect, gap);
        if (spot) options.push({ h, s, spot: { x: spot.x, y: spot.y, l: spot.l, w: spot.w }, col: spot.col, split });
      });
    }
    // Best verdict first; when several units are asked for, the hall where more of them fit; then an
    // evening that needs no partition; then the earliest time slot, so sports that may share a room
    // fill one evening together.
    const want = wanted(ctx, c);
    const room = (h: Hall) => (Number.isFinite(want) && want > 1 && !h.shape ? Math.min(want, capacity(h.z, rect[0], rect[1], gap, want)) : 0);
    // On open ground that is divided anyway, everything goes into the first evening (and is shown every evening).
    const split = (o: Option) => (o.h.mix.divided && isOutdoor(o.h.z) ? 0 : Number(o.split));
    options.sort((a, b) => RANK[verdictIn(c, a.h.z.id)] - RANK[verdictIn(c, b.h.z.id)] || room(b.h) - room(a.h) || split(a) - split(b) || a.s - b.s);
    if (!options.length) {
      const fits1 = (h: Hall) => verdictIn(c, h.z.id) !== "NS" && (h.shape ? shapeFits(h, rect) : fits(rect, freeLength(h, gap), h.W));
      const taken = halls.some((h) => h.fixed.length) && halls.every((h) => h.fixed.length || !fits1(h));
      unplaced.push([c, taken ? "halls are taken by fixed installations or too small" : "too large, failed a requirement, or no compatible hall"]);
      continue;
    }
    const { h, s, spot, col } = options[0]!;
    h.slots[s]!.push({ c, ...spot });
    if (h.shape) { block(h.shape.mask, slotTaken.get(h)![s]!, spot.x, spot.y, spot.l, spot.w, gap); continue; }
    const cols = slotCols.get(h)![s]!;
    if (col >= 0) cols[col]!.y = spot.y + spot.w;
    else cols.push({ x: spot.x, w: spot.l, y: spot.w });
  }
  for (const h of halls) centreSlots(h, gap);
  return { halls, unplaced };
}

/**
 * Try every hall order for the fixed installations and keep the plan that places the most sports.
 * When that leaves sports out and a space can be divided, the same again with division; the plain
 * plan wins a tie. `fill: false` stops after placing one unit per sport (enough to know what fits).
 */
export function pack(ctx: Ctx, codes: string[], verdictIn: VerdictIn, opts: { fill?: boolean } = {}): Plan {
  const zones = packable(ctx.zones);
  if (!zones.length) return { halls: [], unplaced: [], units: {} };
  let best: ReturnType<typeof packOnce> | null = null;
  const passes = [false, ...(zones.some(divisible) ? [true] : [])];
  for (const divide of passes) {
    if (best && !best.unplaced.length) break;
    for (const order of orders(zones.length)) {
      const p = packOnce(ctx, codes, zones, order, verdictIn, divide);
      if (!best || p.unplaced.length < best.unplaced.length) best = p;
    }
  }
  const buildingsOf = (z: Zone) => (hasBuildings(z) ? { buildings: zoneFloor(z).buildings } : {});
  if (opts.fill === false) return { halls: best!.halls.map((h) => ({ zoneId: h.z.id, fixed: h.fixed, slots: h.slots, ...buildingsOf(h.z) })), unplaced: best!.unplaced };
  const gap = ctx.data.config.gap_m;
  const rectOf = (c: string) => variantOf(ctx, c).rect_m;
  const want = (c: string) => wanted(ctx, c);
  const cap = (c: string) => capOf(ctx, c);
  // Fill: where the packer put one unit, put the numbers asked for, or by default a mix of the
  // sports there in similar numbers, up to about 70% of the floor and each sport's limit (fill.ts).
  const filled: FilledHall[] = best!.halls.map((h) => {
    const rules: FillRules = { rectOf, gap, want, cap, apart: h.mix.apart, split: h.mix.split, unitSpace: h.mix.unitSpace };
    return { z: h.z, mix: h.mix, ...fillHall(h.z, h.fixed, h.slots, rules) };
  });
  overflow(ctx, filled, codes, verdictIn, rectOf, gap, want);
  const counted: HallPlan[] = filled.map((h) => ({ zoneId: h.z.id, fixed: h.fixed, slots: h.slots }));
  // A divided outdoor area holds all its sports at the same time: the first evening's layout is every evening's.
  const shown = filled.map((h) => (h.mix.divided && isOutdoor(h.z) && h.slots.slice(1).every((s) => !s.length) ? { ...h, slots: h.slots.map(() => h.slots[0]!) } : h));
  const halls: HallPlan[] = shown.map((h) => ({
    zoneId: h.z.id, fixed: h.fixed, slots: h.slots, ...buildingsOf(h.z),
    ...(h.mix.divided ? { sections: h.slots.map((slot) => sectionsOf(h, slot)) } : {}),
  }));
  const units: Record<string, UnitCount> = {};
  for (const h of counted) for (const p of [...h.fixed, ...h.slots.flat()]) {
    units[p.c] ??= { placed: 0, requested: Number.isFinite(want(p.c)) ? want(p.c) : null, byZone: {} };
    units[p.c]!.placed++;
    units[p.c]!.byZone![h.zoneId] = (units[p.c]!.byZone![h.zoneId] ?? 0) + 1;
  }
  return { halls, unplaced: best!.unplaced, units };
}

type FilledHall = { z: Zone; mix: Mix; fixed: Piece[]; slots: Piece[][] };

/**
 * The sections of a divided space in one time slot (with the fixed installations): sports linked by
 * "may stand side by side" share a section; each section is its units' bounding box, widened to
 * halfway to the next section and kept inside the space. None when nothing needs dividing.
 */
function sectionsOf(h: FilledHall, slot: Piece[]): Section[] {
  const view = [...h.fixed, ...slot];
  const groups = sectionGroups([...new Set(view.map((p) => p.c))], h.mix.split);
  if (groups.length < 2) return [];
  return groups.map((g) => {
    const mine = view.filter((p) => g.includes(p.c));
    const others = view.filter((p) => !g.includes(p.c));
    const m = Math.max(0, Math.min(...g.flatMap((c) => others.map((q) => h.mix.apart(c, q.c)))) / 2 - 0.25);
    const x0 = Math.max(0, Math.min(...mine.map((p) => p.x)) - m), y0 = Math.max(0, Math.min(...mine.map((p) => p.y)) - m);
    const x1 = Math.min(h.z.L!, Math.max(...mine.map((p) => p.x + p.l)) + m), y1 = Math.min(h.z.W!, Math.max(...mine.map((p) => p.y + p.w)) + m);
    return { x: x0, y: y0, l: x1 - x0, w: y1 - y0, sports: g };
  });
}

/**
 * Units asked for that did not fit where the sport is go to other halls, only when the user gave a
 * number. A hall qualifies when the sport is not "not suitable" there and the pair rules allow it
 * beside what is already there: fixed installations stay all week (clear of every evening's sports),
 * a movable sport prefers the same evening in the other hall. Sports take turns, one unit per round,
 * so no sport takes all the spare floor; a sport keeps growing in the hall it already moved into.
 */
function overflow(ctx: Ctx, halls: FilledHall[], codes: string[], verdictIn: VerdictIn,
  rectOf: (c: string) => readonly [number, number], gap: number, want: (c: string) => number) {
  const all = (h: FilledHall) => [...h.fixed, ...h.slots.flat()];
  const count = (c: string) => halls.reduce((n, h) => n + all(h).filter((p) => p.c === c).length, 0);
  const floor = (h: FilledHall) => (hasBuildings(h.z) ? (zoneArea(h.z) ?? 0) - zoneFloor(h.z).blocked : h.z.L! * h.z.W!);
  const free = (h: FilledHall) => floor(h) - all(h).reduce((s, p) => s + p.l * p.w, 0);
  const homes = new Map(codes.map((c) => [c, halls.find((h) => all(h).some((p) => p.c === c))]));
  const needs = codes.filter((c) => Number.isFinite(want(c)) && homes.get(c) && count(c) < want(c));

  /** One more unit of c in another hall; true when placed. */
  const one = (c: string): boolean => {
    const home = homes.get(c)!;
    const fixed = variantOf(ctx, c).permanent;
    const evening = home.slots.findIndex((sl) => sl.some((p) => p.c === c));
    // halls the sport already moved into first, then the most free floor
    const order = halls.filter((h) => h !== home && verdictIn(c, h.z.id) !== "NS")
      .sort((a, b) => Number(all(b).some((p) => p.c === c)) - Number(all(a).some((p) => p.c === c)) || free(b) - free(a));
    for (const h of order) {
      if (fixed) {
        if (!h.fixed.every((p) => h.mix.together(p.c, c)) || !h.slots.flat().every((p) => h.mix.together(p.c, c))) continue;
        const added = addUnits(h.z, h.fixed, h.slots.flat(), c, rectOf(c), gap, 1, h.mix.apart, h.mix.split);
        if (added.length) { h.fixed.push(...added); return true; }
      } else {
        if (!h.fixed.every((p) => h.mix.together(p.c, c)) || !h.slots.flat().every((p) => h.mix.sameRoom(p.c, c))) continue;
        const used = h.slots.findIndex((sl) => sl.some((p) => p.c === c));
        const slots = used >= 0 ? [used] : [evening, ...h.slots.map((_, i) => i).filter((i) => i !== evening)].filter((i) => i >= 0);
        for (const sIdx of slots) {
          if (!h.slots[sIdx]!.every((p) => h.mix.together(p.c, c))) continue;
          const added = addUnits(h.z, h.slots[sIdx]!, h.fixed, c, rectOf(c), gap, 1, h.mix.apart, h.mix.split);
          if (added.length) { h.slots[sIdx]!.push(...added); return true; }
        }
      }
    }
    return false;
  };

  for (let added = true; added;) {
    added = false;
    for (const c of needs) if (count(c) < want(c) && one(c)) added = true;
  }
}
