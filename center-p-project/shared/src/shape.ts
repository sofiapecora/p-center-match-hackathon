/*
 * Non-rectangular spaces. A zone may carry an `outline`: its corner points in metres, in order,
 * x along the length (L) and y along the width (W), origin at the outline's bounding-box corner.
 * L and W are then the bounding box, and the usable area is the polygon's area.
 *
 * The engine answers its questions on a grid: a cell counts as floor when its centre lies inside
 * the outline. Outlines drawn in the app snap to the same grid, so for them the answers are exact;
 * for other outlines they are conservative by at most one cell along each edge.
 */
import type { Zone } from "./types.ts";

export type Pt = [number, number];
/** Grid cell size in metres. */
export const CELL = 0.5;

/** The zone's outline if it has a usable one (three or more corners, non-zero area). */
export function outlineOf(z: Pick<Zone, "outline">): Pt[] | null {
  const o = z.outline;
  return o && o.length >= 3 && polygonArea(o) > 0 ? (o as Pt[]) : null;
}

export function polygonArea(p: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i]!, [x2, y2] = p[(i + 1) % p.length]!;
    s += x1 * y2 - x2 * y1;
  }
  return Math.abs(s) / 2;
}

export function bounds(p: readonly Pt[]) {
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** Moves the outline so its bounding box starts at 0,0, and returns the box as L × W. */
export function normalizeOutline(p: readonly Pt[]): { outline: Pt[]; L: number; W: number; area: number } {
  const b = bounds(p);
  const r = (v: number) => Math.round(v * 1000) / 1000;
  const outline = p.map(([x, y]) => [r(x - b.minX), r(y - b.minY)] as Pt);
  return { outline, L: r(b.maxX - b.minX), W: r(b.maxY - b.minY), area: r(polygonArea(outline)) };
}

/** Even-odd rule; points on an edge may fall either way. */
export function pointInPolygon(p: readonly Pt[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i]!, [xj, yj] = p[j]!;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export interface Mask { nx: number; ny: number; cell: number; free: Uint8Array }

export function rasterize(outline: readonly Pt[], cell = CELL): Mask {
  const b = bounds(outline);
  const nx = Math.max(1, Math.ceil((b.maxX - b.minX) / cell - 1e-9));
  const ny = Math.max(1, Math.ceil((b.maxY - b.minY) / cell - 1e-9));
  const free = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (pointInPolygon(outline, b.minX + (i + 0.5) * cell, b.minY + (j + 0.5) * cell)) free[j * nx + i] = 1;
  }
  return { nx, ny, cell, free };
}

const cells = (m: Mask, metres: number) => Math.max(1, Math.ceil(metres / m.cell - 1e-9));

/** Marks the cells under a rectangle (plus a margin) as taken. */
export function block(m: Mask, taken: Uint8Array, x: number, y: number, l: number, w: number, margin = 0) {
  const i0 = Math.max(0, Math.floor((x - margin) / m.cell + 1e-9)), i1 = Math.min(m.nx, Math.ceil((x + l + margin) / m.cell - 1e-9));
  const j0 = Math.max(0, Math.floor((y - margin) / m.cell + 1e-9)), j1 = Math.min(m.ny, Math.ceil((y + w + margin) / m.cell - 1e-9));
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) taken[j * m.nx + i] = 1;
}

/**
 * Every position where an l × w rectangle (as given, not turned) fits on free, untaken floor.
 * Positions are cell corners, in metres.
 */
export function spots(m: Mask, l: number, w: number, taken?: Uint8Array): { x: number; y: number }[] {
  const cl = cells(m, l), cw = cells(m, w);
  if (cl > m.nx || cw > m.ny) return [];
  const W1 = m.nx + 1;
  const sum = new Int32Array(W1 * (m.ny + 1));
  for (let j = 0; j < m.ny; j++) for (let i = 0; i < m.nx; i++) {
    const k = j * m.nx + i, ok = m.free[k] && !(taken && taken[k]) ? 1 : 0;
    sum[(j + 1) * W1 + i + 1] = ok + sum[j * W1 + i + 1]! + sum[(j + 1) * W1 + i]! - sum[j * W1 + i]!;
  }
  const out: { x: number; y: number }[] = [];
  const need = cl * cw;
  for (let j = 0; j + cw <= m.ny; j++) for (let i = 0; i + cl <= m.nx; i++) {
    const s = sum[(j + cw) * W1 + i + cl]! - sum[j * W1 + i + cl]! - sum[(j + cw) * W1 + i]! + sum[j * W1 + i]!;
    if (s === need) out.push({ x: i * m.cell, y: j * m.cell });
  }
  return out;
}

/** Whether an a × b rectangle fits inside the outline in either orientation, square to its axes. */
export function rectFitsOutline(outline: readonly Pt[], need: readonly number[]): boolean {
  const m = rasterize(outline);
  const [a, b] = need as [number, number];
  return spots(m, a, b).length > 0 || spots(m, b, a).length > 0;
}

/** Longest straight clear run along either axis, in metres. */
export function maxClearLength(outline: readonly Pt[]): number {
  const m = rasterize(outline);
  let best = 0;
  for (let j = 0; j < m.ny; j++) { let run = 0; for (let i = 0; i < m.nx; i++) { run = m.free[j * m.nx + i] ? run + 1 : 0; best = Math.max(best, run); } }
  for (let i = 0; i < m.nx; i++) { let run = 0; for (let j = 0; j < m.ny; j++) { run = m.free[j * m.nx + i] ? run + 1 : 0; best = Math.max(best, run); } }
  return best * m.cell;
}

/** Ready-made outlines for the drawing tool, sized from a bounding box. */
export type ShapePreset = "rectangle" | "L" | "U" | "T";
export function presetOutline(kind: ShapePreset, L: number, W: number): Pt[] {
  const s = (v: number) => Math.max(CELL, Math.round(v / CELL) * CELL);
  const a = s(L / 2), b = s(W / 2), t = s(L / 3);
  switch (kind) {
    case "L": return [[0, 0], [L, 0], [L, b], [a, b], [a, W], [0, W]];
    case "U": return [[0, 0], [L, 0], [L, W], [L - t, W], [L - t, b], [t, b], [t, W], [0, W]];
    case "T": return [[0, 0], [L, 0], [L, b], [L - t, b], [L - t, W], [t, W], [t, b], [0, b]];
    default: return [[0, 0], [L, 0], [L, W], [0, W]];
  }
}

/** Short description for labels: "L-shaped outline, 6 corners". */
export function describeOutline(outline: readonly Pt[]): string {
  return outline.length === 4 ? "rectangle" : `${outline.length}-corner outline`;
}
