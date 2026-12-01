import { RANK, type HallPlan, type Piece, type Plan, type Verdict, type Zone } from "../types.ts";
import { fits } from "./gates.ts";
import { block, outlineOf, rasterize, spots, type Mask } from "../shape.ts";
import { pairOf, variantOf, type Ctx } from "./context.ts";
import { MAX_UNITS, addUnits, capacity, fillHall, type UnitCount } from "./fill.ts";

/** Units to place for a sport: the number asked for, Infinity for "as many as fit" (0 or default),
 *  or 1 for a sport without a number once the user works with given numbers (`fillRest: "one"`). */
export const wanted = (ctx: Pick<Ctx, "options" | "zones">, c: string): number => {
  const n = ctx.options.counts?.[c];
  if (n === undefined) return ctx.options.fillRest === "one" ? 1 : Infinity;
  // at most 12 per building, so the total can be 12 for each hall or area on the site
  return n > 0 ? Math.min(n, MAX_UNITS * Math.max(1, packable(ctx.zones).length)) : Infinity;
};

interface Hall {
  z: Zone; L: number; W: number; cols: { x: number; w: number; y: number }[]; fixed: Piece[]; slots: Piece[][]; xEnd: number;
  /** Set for a non-rectangular space: pieces are placed cell by cell on its floor instead of in columns. */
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

/** Positions for a rectangle in either orientation on the free floor of a shaped hall. */
function shapeSpots(h: Hall, r: Rect, takenIn?: Uint8Array): { x: number; y: number; l: number; w: number }[] {
  const { mask } = h.shape!;
  const taken = takenIn ?? h.shape!.taken;
  const turns = r[0] === r[1] ? [[r[0], r[1]]] : [[r[0], r[1]], [r[1], r[0]]];
  return turns.flatMap(([l, w]) => spots(mask, l!, w!, taken).map((p) => ({ ...p, l: l!, w: w! })));
}

/** Fixed installations go to the first free place from the hall's west end, like the columns of a rectangle. */
function placeFixedShaped(h: Hall, r: Rect, gap: number): Omit<Piece, "c"> | null {
  const best = shapeSpots(h, r).sort((a, b) => a.x - b.x || a.y - b.y)[0];
  if (!best) return null;
  block(h.shape!.mask, h.shape!.taken, best.x, best.y, best.l, best.w, gap);
  return best;
}

/** A movable sport is centred as well as the outline allows. */
function placeMovableShaped(h: Hall, r: Rect, taken?: Uint8Array): Omit<Piece, "c"> | null {
  const cx = h.L / 2, cy = h.W / 2;
  const d = (p: { x: number; y: number; l: number; w: number }) => Math.hypot(p.x + p.l / 2 - cx, p.y + p.w / 2 - cy);
  return shapeSpots(h, r, taken).sort((a, b) => d(a) - d(b))[0] ?? null;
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

function packOnce(ctx: Ctx, codes: string[], zones: Zone[], order: number[], verdictIn: VerdictIn): { halls: Hall[]; unplaced: [string, string][] } {
  const gap = ctx.data.config.gap_m;
  const halls: Hall[] = zones.map((z) => {
    const outline = outlineOf(z);
    const shape = outline ? (() => { const mask = rasterize(outline); return { mask, taken: new Uint8Array(mask.nx * mask.ny) }; })() : undefined;
    return { z, L: z.L!, W: z.W!, cols: [], fixed: [], slots: Array.from({ length: ctx.options.slotCount }, () => [] as Piece[]), xEnd: 0, shape };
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
      if (h.fixed.some((p) => pairOf(ctx.data, p.c, c).relation !== "side_by_side")) continue;
      const p = h.shape ? placeFixedShaped(h, variantOf(ctx, c).rect_m, gap) : placeFixed(h, variantOf(ctx, c).rect_m, gap);
      if (p) { h.fixed.push({ c, ...p }); done = true; break; }
    }
    if (!done) unplaced.push([c, "no hall with room next to compatible sports"]);
  }

  // Per time slot: the columns used in a rectangular hall, or the floor taken in a shaped one.
  const slotCols = new Map<Hall, { x: number; w: number; y: number }[][]>(halls.map((h) => [h, h.slots.map(() => [])]));
  const slotTaken = new Map<Hall, Uint8Array[]>(halls.filter((h) => h.shape).map((h) => [h, h.slots.map(() => h.shape!.taken.slice())]));
  // Sports may share a room only as the pair rules allow: in the same slot only side by side, across slots time sharing too.
  const together = (a: string, b: string) => pairOf(ctx.data, a, b).relation === "side_by_side";
  const sameRoom = (a: string, b: string) => ["time_share", "side_by_side"].includes(pairOf(ctx.data, a, b).relation);

  for (const c of movable) {
    const rect = variantOf(ctx, c).rect_m;
    type Option = { h: Hall; s: number; spot: Omit<Piece, "c">; col: number };
    const options: Option[] = [];
    for (const h of halls) {
      if (verdictIn(c, h.z.id) === "NS") continue;
      if (!h.fixed.every((p) => together(p.c, c))) continue;
      if (!h.slots.flat().every((p) => sameRoom(p.c, c))) continue;
      h.slots.forEach((pieces, s) => {
        if (!pieces.every((p) => together(p.c, c))) return;
        if (h.shape) {
          const spot = placeMovableShaped(h, rect, slotTaken.get(h)![s]);
          if (spot) options.push({ h, s, spot, col: -1 });
          return;
        }
        const spot = slotSpot(h, slotCols.get(h)![s]!, rect, gap);
        if (spot) options.push({ h, s, spot: { x: spot.x, y: spot.y, l: spot.l, w: spot.w }, col: spot.col });
      });
    }
    // Best verdict first; when several units are asked for, the hall where more of them fit; then the
    // earliest time slot, so sports that may share a room fill one evening together.
    const want = wanted(ctx, c);
    const room = (h: Hall) => (Number.isFinite(want) && want > 1 && !h.shape ? Math.min(want, capacity(h.z, rect[0], rect[1], gap, want)) : 0);
    options.sort((a, b) => RANK[verdictIn(c, a.h.z.id)] - RANK[verdictIn(c, b.h.z.id)] || room(b.h) - room(a.h) || a.s - b.s);
    if (!options.length) {
      const fits1 = (h: Hall) => verdictIn(c, h.z.id) !== "NS" && (h.shape ? shapeSpots(h, rect).length > 0 : fits(rect, freeLength(h, gap), h.W));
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

/** Try every hall order for the fixed installations and keep the plan that places the most sports. */
export function pack(ctx: Ctx, codes: string[], verdictIn: VerdictIn): Plan {
  const zones = packable(ctx.zones);
  if (!zones.length) return { halls: [], unplaced: [], units: {} };
  let best: ReturnType<typeof packOnce> | null = null;
  for (const order of orders(zones.length)) {
    const p = packOnce(ctx, codes, zones, order, verdictIn);
    if (!best || p.unplaced.length < best.unplaced.length) best = p;
  }
  const gap = ctx.data.config.gap_m;
  const rectOf = (c: string) => variantOf(ctx, c).rect_m;
  const want = (c: string) => wanted(ctx, c);
  // Fill: where the packer put one unit, put the numbers asked for, or by default a mix of the
  // sports there in similar numbers, up to about 70% of the floor (fill.ts).
  // Guests: sports placed elsewhere that are also allowed in this hall (verdict, pair rules), added by
  // default to its spare floor so a building gets a mix. Never for sports with a number from the user.
  const together = (a: string, b: string) => a === b || pairOf(ctx.data, a, b).relation === "side_by_side";
  const sameRoom = (a: string, b: string) => a === b || ["time_share", "side_by_side"].includes(pairOf(ctx.data, a, b).relation);
  const placed = new Set(best!.halls.flatMap((h) => [...h.fixed, ...h.slots.flat()].map((p) => p.c)));
  const guestsOf = (h: Hall) => {
    const here = [...h.fixed, ...h.slots.flat()];
    const may = (c: string) => placed.has(c) && !here.some((p) => p.c === c) && !Number.isFinite(want(c)) && verdictIn(c, h.z.id) !== "NS";
    const fixed = codes.filter((c) => may(c) && variantOf(ctx, c).permanent && ctx.options.permanentAllowed !== "no" && here.every((p) => together(p.c, c)));
    const slots = h.slots.map((slot) => (slot.length
      ? codes.filter((c) => may(c) && !variantOf(ctx, c).permanent && h.fixed.every((p) => together(p.c, c))
          && slot.every((p) => together(p.c, c)) && h.slots.flat().every((p) => sameRoom(p.c, c)))
      : []));
    return { fixed: h.fixed.length ? fixed : [], slots };
  };
  const filled = best!.halls.map((h) => ({ z: h.z, ...fillHall(h.z, h.fixed, h.slots, rectOf, gap, want, guestsOf(h)) }));
  overflow(ctx, filled, codes, verdictIn, rectOf, gap, want);
  const halls: HallPlan[] = filled.map((h) => ({ zoneId: h.z.id, fixed: h.fixed, slots: h.slots }));
  const units: Record<string, UnitCount> = {};
  for (const h of halls) for (const p of [...h.fixed, ...h.slots.flat()]) {
    units[p.c] ??= { placed: 0, requested: Number.isFinite(want(p.c)) ? want(p.c) : null, byZone: {} };
    units[p.c]!.placed++;
    units[p.c]!.byZone![h.zoneId] = (units[p.c]!.byZone![h.zoneId] ?? 0) + 1;
  }
  return { halls, unplaced: best!.unplaced, units };
}

type FilledHall = { z: Zone; fixed: Piece[]; slots: Piece[][] };

/**
 * Units asked for that did not fit where the sport is go to other halls, only when the user gave a
 * number. A hall qualifies when the sport is not "not suitable" there and the pair rules allow it
 * beside what is already there: fixed installations stay all week (clear of every evening's sports),
 * a movable sport prefers the same evening in the other hall. Sports take turns, one unit per round,
 * so no sport takes all the spare floor; a sport keeps growing in the hall it already moved into.
 */
function overflow(ctx: Ctx, halls: FilledHall[], codes: string[], verdictIn: VerdictIn,
  rectOf: (c: string) => readonly [number, number], gap: number, want: (c: string) => number) {
  const together = (a: string, b: string) => a === b || pairOf(ctx.data, a, b).relation === "side_by_side";
  const sameRoom = (a: string, b: string) => a === b || ["time_share", "side_by_side"].includes(pairOf(ctx.data, a, b).relation);
  const all = (h: FilledHall) => [...h.fixed, ...h.slots.flat()];
  const count = (c: string) => halls.reduce((n, h) => n + all(h).filter((p) => p.c === c).length, 0);
  const free = (h: FilledHall) => h.z.L! * h.z.W! - all(h).reduce((s, p) => s + p.l * p.w, 0);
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
        if (!h.fixed.every((p) => together(p.c, c)) || !h.slots.flat().every((p) => together(p.c, c))) continue;
        const added = addUnits(h.z, h.fixed, h.slots.flat(), c, rectOf(c), gap, 1);
        if (added.length) { h.fixed.push(...added); return true; }
      } else {
        if (!h.fixed.every((p) => together(p.c, c)) || !h.slots.flat().every((p) => sameRoom(p.c, c))) continue;
        const used = h.slots.findIndex((sl) => sl.some((p) => p.c === c));
        const slots = used >= 0 ? [used] : [evening, ...h.slots.map((_, i) => i).filter((i) => i !== evening)].filter((i) => i >= 0);
        for (const sIdx of slots) {
          if (!h.slots[sIdx]!.every((p) => together(p.c, c))) continue;
          const added = addUnits(h.z, h.slots[sIdx]!, h.fixed, c, rectOf(c), gap, 1);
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
