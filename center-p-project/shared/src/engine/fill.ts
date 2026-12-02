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
import { block, freeArea, freeAt as freeOn, outlineOf, polygonArea, spots } from "../shape.ts";
import { hasBuildings, plainRect, zoneFloor } from "../buildings.ts";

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

/** Floor grid of a zone (around its buildings) with the given pieces (plus the gap around them) marked as taken.
 *  Large areas (outdoor fields) use a 1 m grid instead of 0.5 m: four times fewer cells to search. */
function floorOf(z: Zone, taken: Box[], gap: number) {
  const mask = zoneFloor(z).mask;
  const used = new Uint8Array(mask.nx * mask.ny);
  for (const p of taken) block(mask, used, p.x, p.y, p.l, p.w, gap);
  return { mask, used };
}

/** Bounding box of some boxes. */
export function boxOf(list: Box[]): Box {
  const x = Math.min(...list.map((p) => p.x)), y = Math.min(...list.map((p) => p.y));
  return { x, y, l: Math.max(...list.map((p) => p.x + p.l)) - x, w: Math.max(...list.map((p) => p.y + p.w)) - y };
}

/** Sections of a divided space: sports linked by "may stand side by side" (not split), as connected groups. */
export function sectionGroups(codes: string[], split: (a: string, b: string) => boolean): string[][] {
  const groups: string[][] = [];
  for (const c of codes) {
    const linked = groups.filter((g) => g.some((d) => !split(c, d)));
    const merged = [c, ...linked.flat()];
    for (const g of linked) groups.splice(groups.indexOf(g), 1);
    groups.push(merged);
  }
  return groups;
}

/** The other sections' clusters that sport c must keep its whole section away from, and the rest of its own section. */
function wallsFor(c: string, pieces: Piece[], rules: Pick<FillRules, "split" | "apart">): { mine: Box[]; walls: { box: Box; d: number }[] } {
  if (!rules.split) return { mine: [], walls: [] };
  const groups = sectionGroups([...new Set([c, ...pieces.map((p) => p.c)])], rules.split);
  const own = groups.find((g) => g.includes(c))!;
  return {
    mine: pieces.filter((p) => own.includes(p.c) && p.c !== c),
    walls: groups.filter((g) => g !== own).map((g) => ({ box: boxOf(pieces.filter((p) => g.includes(p.c))), d: Math.max(...g.map((d) => rules.apart(c, d))) })),
  };
}

/** Distance between the nearest edges of two boxes (0 when they touch or overlap). */
const edgeGap = (p: Box, q: Box) => Math.hypot(Math.max(0, q.x - (p.x + p.l), p.x - (q.x + q.l)), Math.max(0, q.y - (p.y + p.w), p.y - (q.y + q.w)));

/** Is an l × w box at x, y (a grid corner) entirely on free, untaken floor? */
const freeAt = (f: ReturnType<typeof floorOf>, x: number, y: number, l: number, w: number) => freeOn(f.mask, x, y, l, w, f.used);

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
/** Most units of one sport in one screening, for the smallest footprints (10 blocks of pool tables, 10 shooting ranges). */
export const MAX_UNITS = 10;
/** Fewest units the limit allows, for the largest footprints. */
export const MIN_CAP = 2;
/** About this much floor for one sport's cluster: the limit for larger footprints (3 casting fields of 40 × 20 m). */
export const CLUSTER_M2 = 2400;
/** Most units of one sport, from the size of one unit: small footprints up to MAX_UNITS, large ones fewer.
 *  Applies to the default fill and to numbers the user gives. */
export const unitCap = (rect: readonly [number, number]): number =>
  Math.max(MIN_CAP, Math.min(MAX_UNITS, Math.floor(CLUSTER_M2 / (rect[0] * rect[1]))));
/** By default units are added until about this share of the floor is used: room to walk and breathe.
 *  Numbers the user gives are placed in full. */
export const TARGET_SHARE = 0.7;

/** Minimum edge distance from a unit of one sport to a piece of another (normal gap, or a partition between sections). */
export type Apart = (q: Piece) => number;

/**
 * One more a × b unit for a sport: right beside its own units when there is room (cheap to check),
 * otherwise the first free place bottom-left. Never closer to other sports than `away` says
 * (gap + CLUSTER_GAP by default).
 */
function placeOne(f: ReturnType<typeof floorOf>, a: number, b: number, gap: number, own: Box[], others: Piece[], tidy = false,
  away: Apart = () => gap + CLUSTER_GAP, sections: ReturnType<typeof wallsFor> = { mine: [], walls: [] }, unitSpace = UNIT_SPACE): Box | null {
  const turns = (a === b ? [[a, b]] : [[a, b], [b, a]]) as [number, number][];
  // In a divided space the section with the new unit must stay clear of the other sections as a whole,
  // so every section is a rectangle that does not reach into another.
  const { mine, walls } = sections;
  const grown = (p: Box) => boxOf([...mine, ...own, p]);
  const apart = (p: Box) => others.every((q) => edgeGap(p, q) >= away(q) - 1e-9) && walls.every((w) => edgeGap(grown(p), w.box) >= w.d - 1e-9);
  // tidy (default numbers): same orientation as its units and as close to its first unit as possible,
  // so clusters form neat rows. Given numbers pack tighter instead (left to right), so they fit when they can.
  const first = tidy ? own[0] : undefined;
  const turned = (p: Box) => (first && p.l !== first.l ? 1 : 0);
  const reach = (p: Box) => (first ? Math.abs(p.x - first.x) + Math.abs(p.y - first.y) : 0);
  let best: Box | undefined = own
    .flatMap((q) => turns.flatMap(([l, w]) => besides(q, l, w, gap + unitSpace, f.mask.cell)))
    .filter((p) => freeAt(f, p.x, p.y, p.l, p.w) && apart(p))
    .sort((p, q) => turned(p) - turned(q) || reach(p) - reach(q) || p.x - q.x || p.y - q.y)[0];
  if (!best) {
    // First free place from the west, then the south: one pass over the spots (large areas have tens of thousands).
    for (const [l, w] of turns) {
      for (const p of spots(f.mask, l, w, f.used)) {
        if (best && (p.x > best.x || (p.x === best.x && p.y >= best.y))) continue;
        const spot = { ...p, l, w };
        if (apart(spot)) best = spot;
      }
    }
  }
  if (!best) return null;
  block(f.mask, f.used, best.x, best.y, best.l, best.w, gap);
  return best;
}

/** Floor area for the default fill budget: the free floor around buildings, the outline, or length × width. */
const areaOf = (z: Zone) => (hasBuildings(z) ? freeArea(zoneFloor(z).mask) : outlineOf(z) ? polygonArea(outlineOf(z)!) : z.L! * z.W!);

/** How many a × b units fit in the empty zone (used to prefer a hall when several are asked for). */
export function capacity(z: Zone, a: number, b: number, gap: number, limit: number): number {
  if (plainRect(z)) return tile(z.L!, z.W!, a, b, gap + UNIT_SPACE).length;
  const f = floorOf(z, [], gap);
  const out: Box[] = [];
  let p: Box | null;
  while (out.length < limit && (p = placeOne(f, a, b, gap, out, []))) out.push(p);
  return out.length;
}

/** What the fill needs to know about the sports: footprint, units asked for, the limit, and spacing between sports. */
export interface FillRules {
  rectOf(c: string): readonly [number, number];
  gap: number;
  /** Units asked for; Infinity = as many as fit (within the floor budget). */
  want(c: string): number;
  /** Most units of the sport (unitCap). */
  cap(c: string): number;
  /** Minimum edge distance between units of two different sports in the same layer. */
  apart(a: string, b: string): number;
  /** a and b are in separate sections of a divided space: their clusters' bounding boxes stay `apart`. */
  split?(a: string, b: string): boolean;
  /** Extra space between units of the same sport (default UNIT_SPACE). */
  unitSpace?: number;
}

/**
 * Grows each sport already in a layer (the fixed installations, or one evening slot) unit by unit:
 * sports take turns, so a mix of sports ends up in similar numbers; each sport grows as one cluster
 * with space between clusters. Sports without a number stop at TARGET_SHARE of the floor; given
 * numbers are placed in full when they fit. No sport goes past its limit. `blockers` are pieces of
 * other layers to keep clear of.
 */
function growLayer(z: Zone, layer: Piece[], blockers: Piece[], rules: FillRules): Piece[] {
  const { rectOf, gap, want } = rules;
  const most = (c: string) => Math.min(want(c), rules.cap(c));
  const f = floorOf(z, [...layer, ...blockers], gap);
  const out = [...layer];
  const codes = [...new Set(layer.map((p) => p.c))];
  const budget = TARGET_SHARE * areaOf(z);
  let used = [...layer, ...blockers].reduce((sum, p) => sum + p.l * p.w, 0);
  const count = (c: string) => out.filter((p) => p.c === c).length;
  // Sports without a number stop together once one of them reaches the floor budget (or has no
  // room left), so the mix stays in similar numbers; given numbers keep going until reached.
  let defaultsDone = false;
  for (let added = true; added;) {
    added = false;
    let budgetHit = false;
    for (const c of codes) {
      const [a, b] = rectOf(c), byDefault = !Number.isFinite(want(c));
      if (count(c) >= most(c) || (byDefault && defaultsDone)) continue;
      if (byDefault && used + a * b > budget) { budgetHit = true; continue; }    // default: leave room
      const others = [...out.filter((q) => q.c !== c), ...blockers];
      const p = placeOne(f, a, b, gap, out.filter((q) => q.c === c), others, byDefault, (q) => rules.apart(c, q.c), wallsFor(c, others, rules), rules.unitSpace);
      if (p) { out.push({ c, ...p }); used += a * b; added = true; } else if (byDefault) budgetHit = true;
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
export function fillHall(z: Zone, fixed: Piece[], slots: Piece[][], rules: FillRules): { fixed: Piece[]; slots: Piece[][] } {
  const { rectOf, gap, want } = rules;
  const allSlots = slots.flat();
  const newFixed = fixed.length ? growLayer(z, fixed, allSlots, rules) : fixed;
  const newSlots = slots.map((slot) => {
    if (!slot.length) return slot;
    const codes = new Set(slot.map((p) => p.c));
    if (codes.size === 1 && !newFixed.length && plainRect(z)) {
      const c = slot[0]!.c, [a, b] = rectOf(c);
      const units = tile(z.L!, z.W!, a, b, gap + (rules.unitSpace ?? UNIT_SPACE));
      const room = Math.min(rules.cap(c), Number.isFinite(want(c)) ? want(c) : Math.max(1, Math.floor((TARGET_SHARE * areaOf(z)) / (a * b))));
      return firstUnits(units, Math.min(room, units.length), z.L!, z.W!).map((p) => ({ c, ...p }));
    }
    return growLayer(z, slot, newFixed, rules);
  });
  return { fixed: newFixed, slots: newSlots };
}


/**
 * Up to n more units of one sport in a hall layer (packed tight, as one cluster, clear of the
 * layer's other sports and of `blockers`). Used when the units asked for do not fit where the sport
 * already is: the rest goes to another hall. Returns only the new pieces.
 */
export function addUnits(z: Zone, layer: Piece[], blockers: Piece[], c: string, rect: readonly [number, number],
  gap: number, n: number, apart?: (a: string, b: string) => number, split?: (a: string, b: string) => boolean): Piece[] {
  const f = floorOf(z, [...layer, ...blockers], gap);
  const own: Piece[] = layer.filter((p) => p.c === c);
  const others = [...layer.filter((p) => p.c !== c), ...blockers];
  const added: Piece[] = [];
  const away: Apart | undefined = apart && ((q) => apart(c, q.c));
  let p: Box | null;
  const sections = apart ? wallsFor(c, others, { apart, split }) : undefined;
  while (added.length < n && (p = placeOne(f, rect[0], rect[1], gap, [...own, ...added], others, false, away, sections))) added.push({ c, ...p });
  return added;
}
