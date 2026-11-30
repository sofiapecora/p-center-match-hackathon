import { RANK, type HallPlan, type Piece, type Plan, type Verdict, type Zone } from "../types.ts";
import { fits } from "./gates.ts";
import { block, outlineOf, rasterize, spots, type Mask } from "../shape.ts";
import { pairOf, variantOf, type Ctx } from "./context.ts";

interface Hall {
  z: Zone; L: number; W: number; cols: { x: number; w: number; y: number }[]; fixed: Piece[]; slots: Piece[][]; xEnd: number;
  /** Set for a non-rectangular space: pieces are placed cell by cell on its floor instead of in columns. */
  shape?: { mask: Mask; taken: Uint8Array };
}
type VerdictIn = (code: string, zoneId: string) => Verdict;
type Rect = readonly [number, number];

/** Zones that can be fitted: indoor (or unclassified) rooms with a known length and width. */
export const packable = (zones: Zone[]): Zone[] => zones.filter((z) => z.kind !== "outdoor_area" && z.setting !== "outdoor" && !!z.L && !!z.W);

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
function shapeSpots(h: Hall, r: Rect): { x: number; y: number; l: number; w: number }[] {
  const { mask, taken } = h.shape!;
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
function placeMovableShaped(h: Hall, r: Rect): Omit<Piece, "c"> | null {
  const cx = h.L / 2, cy = h.W / 2;
  const d = (p: { x: number; y: number; l: number; w: number }) => Math.hypot(p.x + p.l / 2 - cx, p.y + p.w / 2 - cy);
  return shapeSpots(h, r).sort((a, b) => d(a) - d(b))[0] ?? null;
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

  for (const c of movable) {
    const rect = variantOf(ctx, c).rect_m;
    const usable = (h: Hall) => verdictIn(c, h.z.id) !== "NS" && (h.shape ? shapeSpots(h, rect).length > 0 : fits(rect, freeLength(h, gap), h.W));
    const options = halls
      .filter((h) => usable(h) && !h.fixed.length)
      .map((h) => ({ h, s: h.slots.findIndex((s) => s.length === 0) }))
      .filter((o) => o.s >= 0 && o.h.slots.flat().every((p) => ["time_share", "side_by_side"].includes(pairOf(ctx.data, p.c, c).relation)));
    options.sort((a, b) => RANK[verdictIn(c, a.h.z.id)] - RANK[verdictIn(c, b.h.z.id)] || a.s - b.s);
    if (!options.length) {
      const taken = halls.some((h) => h.fixed.length) && halls.every((h) => h.fixed.length || !usable(h));
      unplaced.push([c, taken ? "halls are taken by fixed installations or too small" : "too large, failed a requirement, or no compatible hall"]);
      continue;
    }
    const { h, s } = options[0]!;
    if (h.shape) { h.slots[s]!.push({ c, ...placeMovableShaped(h, rect)! }); continue; }
    const [a, b] = rect;
    const [l, w] = a <= h.L - h.xEnd && b <= h.W ? [a, b] : [b, a];
    h.slots[s]!.push({ c, x: h.xEnd ? h.xEnd + gap : (h.L - l) / 2, y: (h.W - w) / 2, l, w });
  }
  return { halls, unplaced };
}

/** Try every hall order for the fixed installations and keep the plan that places the most sports. */
export function pack(ctx: Ctx, codes: string[], verdictIn: VerdictIn): Plan {
  const zones = packable(ctx.zones);
  if (!zones.length) return { halls: [], unplaced: [] };
  let best: ReturnType<typeof packOnce> | null = null;
  for (const order of orders(zones.length)) {
    const p = packOnce(ctx, codes, zones, order, verdictIn);
    if (!best || p.unplaced.length < best.unplaced.length) best = p;
  }
  const halls: HallPlan[] = best!.halls.map((h) => ({ zoneId: h.z.id, fixed: h.fixed, slots: h.slots }));
  return { halls, unplaced: best!.unplaced };
}
