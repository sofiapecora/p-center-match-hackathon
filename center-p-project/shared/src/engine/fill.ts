/*
 * Units per sport. A variant's footprint (`rect_m`) is one unit: one archery range, one block of
 * 4 boule pistes, one block of 6 pool tables. After the packer has decided which sport goes into
 * which hall and evening slot (verdicts and suggestions depend only on that), this step puts as
 * many units there as the user asked for, or as many as fit ("auto", the default).
 *
 * - A sport alone in an empty hall slot is tiled with the best of several grid patterns
 *   (both orientations, and two-block patterns that mix them). The pattern is centred once and
 *   units are taken from it in order, so adding one never moves the others.
 * - Fixed installations sharing a hall, and non-rectangular halls, are filled cell by cell on the
 *   free floor, bottom-left first.
 */
import type { Piece, Zone } from "../types.ts";
import { block, outlineOf, polygonArea, rasterize, spots, type Pt } from "../shape.ts";

export interface Box { x: number; y: number; l: number; w: number }
/** Units placed per sport, and how many were asked for (null = auto, as many as fit). */
export interface UnitCount { placed: number; requested: number | null; byZone?: Record<string, number> }

const fitCount = (len: number, size: number, gap: number) => (size > len + 1e-9 ? 0 : Math.floor((len + gap + 1e-9) / (size + gap)));

function grid(x0: number, y0: number, cols: number, rows: number, l: number, w: number, gap: number): Box[] {
  const out: Box[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push({ x: x0 + c * (l + gap), y: y0 + r * (w + gap), l, w });
  return out;
}

/**
 * Identical a × b units in an empty L × W hall, `gap` metres apart, turned freely.
 * Tries plain grids in both orientations and every two-block split (one orientation on one side
 * of a cut, the other beyond it), along both axes. Returns the pattern with the most units;
 * ties keep the plain grid in the variant's own orientation.
 */
export function tile(L: number, W: number, a: number, b: number, gap: number): Box[] {
  const patterns: Box[][] = [];
  for (const [l, w] of a === b ? [[a, b]] : [[a, b], [b, a]]) {
    patterns.push(grid(0, 0, fitCount(L, l!, gap), fitCount(W, w!, gap), l!, w!, gap));
    // split along the length: i columns of l × w, then the other orientation in the rest
    for (let i = 1; i < fitCount(L, l!, gap); i++) {
      const rest = L - i * (l! + gap);
      patterns.push([...grid(0, 0, i, fitCount(W, w!, gap), l!, w!, gap),
        ...grid(i * (l! + gap), 0, fitCount(rest, w!, gap), fitCount(W, l!, gap), w!, l!, gap)]);
    }
    // split across the width: j rows of l × w, then the other orientation in the rest
    for (let j = 1; j < fitCount(W, w!, gap); j++) {
      const rest = W - j * (w! + gap);
      patterns.push([...grid(0, 0, fitCount(L, l!, gap), j, l!, w!, gap),
        ...grid(0, j * (w! + gap), fitCount(L, w!, gap), fitCount(rest, l!, gap), w!, l!, gap)]);
    }
  }
  return patterns.reduce((best, p) => (p.length > best.length ? p : best), patterns[0] ?? []);
}

/**
 * The first n units of the full pattern. The whole pattern is centred once, so its positions do
 * not depend on n: adding a unit takes the next place and the others stay where they were.
 * Units are taken row by row from one corner, so they stay together as one block.
 */
function firstUnits(units: Box[], n: number, L: number, W: number): Box[] {
  if (!units.length) return [];
  const maxX = Math.max(...units.map((p) => p.x + p.l)), maxY = Math.max(...units.map((p) => p.y + p.w));
  const dx = (L - maxX) / 2, dy = (W - maxY) / 2;
  return [...units].sort((p, q) => p.y - q.y || p.x - q.x).slice(0, n).map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));
}

/** Floor grid of a zone with the given pieces (plus the gap around them) marked as taken. */
/** Large areas (outdoor fields) use a 1 m grid instead of 0.5 m: four times fewer cells to search. */
const LARGE_M2 = 3000;

function floorOf(z: Zone, taken: Box[], gap: number) {
  const outline: Pt[] = outlineOf(z) ?? [[0, 0], [z.L!, 0], [z.L!, z.W!], [0, z.W!]];
  const mask = rasterize(outline, z.L! * z.W! > LARGE_M2 ? 1 : undefined);
  const used = new Uint8Array(mask.nx * mask.ny);
  for (const p of taken) block(mask, used, p.x, p.y, p.l, p.w, gap);
  return { mask, used };
}

/** Distance between the nearest edges of two boxes (0 when they touch or overlap). */
const edgeGap = (p: Box, q: Box) => Math.hypot(Math.max(0, q.x - (p.x + p.l), p.x - (q.x + q.l)), Math.max(0, q.y - (p.y + p.w), p.y - (q.y + q.w)));

/** Is an l × w box at x, y (a grid corner) entirely on free, untaken floor? */
function freeAt(f: ReturnType<typeof floorOf>, x: number, y: number, l: number, w: number): boolean {
  const m = f.mask, c = m.cell;
  if (x < -1e-9 || y < -1e-9) return false;
  const i0 = Math.round(x / c), j0 = Math.round(y / c);
  const cl = Math.ceil(l / c - 1e-9), cw = Math.ceil(w / c - 1e-9);
  if (i0 + cl > m.nx || j0 + cw > m.ny) return false;
  for (let j = j0; j < j0 + cw; j++) for (let i = i0; i < i0 + cl; i++) {
    const k = j * m.nx + i;
    if (!m.free[k] || f.used[k]) return false;
  }
  return true;
}

/** Grid-aligned places right beside a unit (after the gap), in both orientations. */
function besides(q: Box, l: number, w: number, gap: number, cell: number): Box[] {
  const up = (v: number) => Math.ceil(v / cell - 1e-9) * cell, down = (v: number) => Math.floor(v / cell + 1e-9) * cell;
  return [
    { x: up(q.x + q.l + gap), y: q.y }, { x: down(q.x - gap - l), y: q.y },
    { x: q.x, y: up(q.y + q.w + gap) }, { x: q.x, y: down(q.y - gap - w) },
  ].map((p) => ({ ...p, l, w }));
}

/** Extra space kept between the clusters of different sports, on top of the normal gap. */
export const CLUSTER_GAP = 2;
/** A little extra space between units of the same sport, so a cluster does not look like a car park. */
export const UNIT_SPACE = 0.5;
/** Most units of one sport in one building (one hall layer). More than 12 (72 pool tables, 12 archery
 *  ranges) in one building is not a realistic plan; more go to other halls when the user asks. */
export const MAX_UNITS = 12;
/** By default units are added until about this share of the floor is used: room to walk and breathe.
 *  Numbers the user gives are placed in full. */
export const TARGET_SHARE = 0.7;

/**
 * One more a × b unit for a sport: right beside its own units when there is room (cheap to check),
 * otherwise the first free place bottom-left. Never closer than gap + CLUSTER_GAP to other sports.
 */
function placeOne(f: ReturnType<typeof floorOf>, a: number, b: number, gap: number, own: Box[], others: Box[], tidy = false): Box | null {
  const turns = (a === b ? [[a, b]] : [[a, b], [b, a]]) as [number, number][];
  const apart = (p: Box) => others.every((q) => edgeGap(p, q) >= gap + CLUSTER_GAP - 1e-9);
  // tidy (default numbers): same orientation as its units and as close to its first unit as possible,
  // so clusters form neat rows. Given numbers pack tighter instead (left to right), so they fit when they can.
  const first = tidy ? own[0] : undefined;
  const turned = (p: Box) => (first && p.l !== first.l ? 1 : 0);
  // the cluster's outline after adding p: keep it as compact and square as possible (a neat grid,
  // filled row by row), not a long line or a staircase
  const reach = (p: Box) => {
    if (!first) return 0;
    const xs = [...own, p].flatMap((q) => [q.x, q.x + q.l]), ys = [...own, p].flatMap((q) => [q.y, q.y + q.w]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    return Math.max(w, h) * 1000 + w * h;
  };
  let best: Box | undefined = own
    .flatMap((q) => turns.flatMap(([l, w]) => besides(q, l, w, gap + UNIT_SPACE, f.mask.cell)))
    .filter((p) => freeAt(f, p.x, p.y, p.l, p.w) && apart(p))
    .sort((p, q) => turned(p) - turned(q) || reach(p) - reach(q) || p.x - q.x || p.y - q.y)[0];
  if (!best) {
    for (const [l, w] of turns) {
      const spot = spots(f.mask, l, w, f.used).map((p) => ({ ...p, l, w })).sort((p, q) => p.x - q.x || p.y - q.y).find(apart);
      if (spot && (!best || spot.x < best.x || (spot.x === best.x && spot.y < best.y))) best = spot;
    }
  }
  if (!best) return null;
  block(f.mask, f.used, best.x, best.y, best.l, best.w, gap);
  return best;
}

const areaOf = (z: Zone) => (outlineOf(z) ? polygonArea(outlineOf(z)!) : z.L! * z.W!);

/** How many a × b units fit in the empty zone (used to prefer a hall when several are asked for). */
export function capacity(z: Zone, a: number, b: number, gap: number, limit: number): number {
  if (!outlineOf(z)) return tile(z.L!, z.W!, a, b, gap + UNIT_SPACE).length;
  const f = floorOf(z, [], gap);
  const out: Box[] = [];
  let p: Box | null;
  while (out.length < limit && (p = placeOne(f, a, b, gap, out, []))) out.push(p);
  return out.length;
}

/**
 * Grows each sport already in a layer (the fixed installations, or one evening slot) unit by unit:
 * sports take turns, so a mix of sports ends up in similar numbers; each sport grows as one cluster
 * with space between clusters. Sports without a number stop at TARGET_SHARE of the floor; given
 * numbers are placed in full when they fit. `blockers` are pieces of other layers to keep clear of.
 */
function growLayer(z: Zone, layer: Piece[], blockers: Piece[], rectOf: (c: string) => readonly [number, number],
  gap: number, want: (c: string) => number, guests: string[] = []): Piece[] {
  const f = floorOf(z, [...layer, ...blockers], gap);
  const out = [...layer];
  // the layer's own sports, then other sports allowed here ("guests") so a building gets a mix
  const codes = [...new Set([...layer.map((p) => p.c), ...guests])];
  const budget = TARGET_SHARE * areaOf(z);
  let used = [...layer, ...blockers].reduce((sum, p) => sum + p.l * p.w, 0);
  const count = (c: string) => out.filter((p) => p.c === c).length;
  // Sports without a number stop together once one of them reaches the floor budget, so the mix
  // stays in similar numbers; a sport with no room left stops alone. Given numbers keep going.
  let defaultsDone = false;
  const stuck = new Set<string>();
  for (let added = true; added;) {
    added = false;
    let budgetHit = false;
    for (const c of codes) {
      const [a, b] = rectOf(c), byDefault = !Number.isFinite(want(c));
      if (count(c) >= Math.min(want(c), MAX_UNITS) || stuck.has(c) || (byDefault && defaultsDone)) continue;
      if (byDefault && used + a * b > budget) {                                   // default: leave room
        // a sport that is level with the others ends the round for all (similar numbers); one that
        // is behind (e.g. a large guest that does not fit the budget) just stops by itself
        const behind = codes.some((o) => o !== c && !stuck.has(o) && count(o) > count(c));
        if (behind) stuck.add(c); else budgetHit = true;
        continue;
      }
      const p = placeOne(f, a, b, gap, out.filter((q) => q.c === c), [...out.filter((q) => q.c !== c), ...blockers], byDefault);
      if (p) { out.push({ c, ...p }); used += a * b; added = true; } else stuck.add(c);
    }
    if (budgetHit) defaultsDone = true;
  }
  return out;
}

/**
 * Units for one hall. Fixed installations first (kept clear of every evening's sports, since they
 * stay all week), then each evening slot (kept clear of the fixed installations). A single sport
 * alone in an empty rectangular hall gets the best grid pattern instead, taken in order so adding
 * a unit never moves the others.
 */
export function fillHall(z: Zone, fixed: Piece[], slots: Piece[][], rectOf: (c: string) => readonly [number, number],
  gap: number, want: (c: string) => number, guests: { fixed: string[]; slots: string[][] } = { fixed: [], slots: [] }): { fixed: Piece[]; slots: Piece[][] } {
  const allSlots = slots.flat();
  const newFixed = fixed.length ? growLayer(z, fixed, allSlots, rectOf, gap, want, guests.fixed) : fixed;
  const newSlots = slots.map((slot, s) => {
    if (!slot.length) return slot;
    const codes = new Set(slot.map((p) => p.c));
    const slotGuests = guests.slots[s] ?? [];
    if (codes.size === 1 && !slotGuests.length && !newFixed.length && !outlineOf(z)) {
      const c = slot[0]!.c, [a, b] = rectOf(c);
      const units = tile(z.L!, z.W!, a, b, gap + UNIT_SPACE);
      const room = Number.isFinite(want(c)) ? want(c) : Math.max(1, Math.floor((TARGET_SHARE * areaOf(z)) / (a * b)));
      return firstUnits(units, Math.min(room, MAX_UNITS, units.length), z.L!, z.W!).map((p) => ({ c, ...p }));
    }
    return growLayer(z, slot, newFixed, rectOf, gap, want, slotGuests);
  });
  return { fixed: newFixed, slots: newSlots };
}


/**
 * Up to n more units of one sport in a hall layer (packed tight, as one cluster, clear of the
 * layer's other sports and of `blockers`). Used when the units asked for do not fit where the sport
 * already is: the rest goes to another hall. Returns only the new pieces.
 */
export function addUnits(z: Zone, layer: Piece[], blockers: Piece[], c: string, rect: readonly [number, number],
  gap: number, n: number): Piece[] {
  const f = floorOf(z, [...layer, ...blockers], gap);
  const own: Piece[] = layer.filter((p) => p.c === c);
  const others = [...layer.filter((p) => p.c !== c), ...blockers];
  const added: Piece[] = [];
  const room = Math.min(n, MAX_UNITS - own.length);                          // at most 12 per building
  let p: Box | null;
  while (added.length < room && (p = placeOne(f, rect[0], rect[1], gap, [...own, ...added], others))) added.push({ c, ...p });
  return added;
}
