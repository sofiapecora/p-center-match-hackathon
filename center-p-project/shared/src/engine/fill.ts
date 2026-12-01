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
import { block, outlineOf, rasterize, spots, type Pt } from "../shape.ts";

export interface Box { x: number; y: number; l: number; w: number }
/** Units placed per sport, and how many were asked for (null = auto, as many as fit). */
export interface UnitCount { placed: number; requested: number | null }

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

/** One more a × b unit on the free floor; marks it as taken. Next to `near` (units of the same
 *  sport) when given, so a sport's units stay together; otherwise bottom-left first. */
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

/** One more a × b unit on the free floor; marks it as taken. Next to `near` (units of the same
 *  sport) when there is room right beside one, so a sport's units stay together; otherwise
 *  bottom-left first. Checking the places beside a unit is cheap, so large fields stay fast. */
function placeOne(f: ReturnType<typeof floorOf>, a: number, b: number, gap: number, near: Box[] = []): Box | null {
  const turns = (a === b ? [[a, b]] : [[a, b], [b, a]]) as [number, number][];
  let best: Box | undefined = near
    .flatMap((q) => turns.flatMap(([l, w]) => besides(q, l, w, gap, f.mask.cell)))
    .filter((p) => freeAt(f, p.x, p.y, p.l, p.w))
    .sort((p, q) => p.x - q.x || p.y - q.y)[0];
  if (!best) {
    const closeness = (p: Box) => (near.length ? Math.min(...near.map((q) => edgeGap(p, q))) : 0);
    // bottom-left: the first free spot per orientation is enough when nothing is near
    const all = turns.flatMap(([l, w]) => spots(f.mask, l, w, f.used).map((p) => ({ ...p, l, w })));
    best = near.length
      ? all.map((p) => ({ p, d: closeness(p) })).sort((u, v) => u.d - v.d || u.p.x - v.p.x || u.p.y - v.p.y)[0]?.p
      : all.sort((p, q) => p.x - q.x || p.y - q.y)[0];
  }
  if (!best) return null;
  block(f.mask, f.used, best.x, best.y, best.l, best.w, gap);
  return best;
}

/** How many a × b units fit in the empty zone (used to prefer a hall when several are asked for). */
export function capacity(z: Zone, a: number, b: number, gap: number, limit: number): number {
  if (!outlineOf(z)) return tile(z.L!, z.W!, a, b, gap).length;
  const f = floorOf(z, [], gap);
  let n = 0;
  while (n < limit && placeOne(f, a, b, gap)) n++;
  return n;
}

/**
 * A movable sport alone in a slot of an otherwise empty hall: replace its single piece by
 * `want` units (Infinity = as many as fit).
 */
export function fillSlot(z: Zone, c: string, rect: readonly [number, number], gap: number, want: number): Piece[] {
  if (!outlineOf(z)) {
    const units = tile(z.L!, z.W!, rect[0], rect[1], gap);
    return firstUnits(units, Math.min(want, units.length), z.L!, z.W!).map((p) => ({ c, ...p }));
  }
  const f = floorOf(z, [], gap);
  const out: Piece[] = [];
  let p: Box | null;
  while (out.length < want && (p = placeOne(f, rect[0], rect[1], gap, out))) out.push({ c, ...p });
  return out;
}

/**
 * Fixed installations sharing a hall: add units of each sport already there, round-robin, until
 * every sport has what was asked for or nothing more fits. Each new unit goes next to the units of
 * its own sport, so a sport's units form one cluster. Existing pieces never move.
 */
export function fillFixed(z: Zone, fixed: Piece[], rectOf: (c: string) => readonly [number, number], gap: number,
  want: (c: string) => number): Piece[] {
  const f = floorOf(z, fixed, gap);
  const out = [...fixed];
  const codes = [...new Set(fixed.map((p) => p.c))];
  const count = (c: string) => out.filter((p) => p.c === c).length;
  for (let added = true; added;) {
    added = false;
    for (const c of codes) {
      if (count(c) >= want(c)) continue;
      const p = placeOne(f, rectOf(c)[0], rectOf(c)[1], gap, out.filter((q) => q.c === c));   // next to its own units
      if (p) { out.push({ c, ...p }); added = true; }
    }
  }
  return out;
}
