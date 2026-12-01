import type { Builder, Colour, Vec } from "../geometry.ts";
import { arcPoints, hex, pointAt } from "../geometry.ts";

/** Footprint in local coordinates: A along the first side, D along the second. */
export interface Dims { A: number; D: number }
export interface DynamicContext<S> { time: number; roofY: number; dims: Dims; variantKey: string; state: S }
/** One sport's 3D model. `build` returns whatever `dynamic` needs later. */
export interface SportModel<S = any> {
  code: string;
  build(b: Builder, dims: Dims, variantKey: string): S;
  dynamic?(b: Builder, ctx: DynamicContext<S>): void;
}

const OVER_ROOF = "#ff5a36";
/** Dashed flight arcs; the part above the roof turns solid red. */
export function drawArcs(b: Builder, time: number, roofY: number, colour: Colour, arcs: [Vec, Vec, number, number][]) {
  for (const [p0, p1, apex, phase] of arcs) {
    const pts = arcPoints(p0, p1, apex);
    let seg: Vec[] = [], red = false;
    const flush = () => { if (seg.length > 1) b.line(seg, red ? OVER_ROOF : colour, red ? 2.4 : 1.4, { dash: red ? null : [5, 4], a: red ? 1 : 0.9 }); };
    pts.forEach((q, i) => {
      const above = q[1] > roofY;
      if (i && above !== red) { seg.push(q); flush(); seg = [q]; red = above; } else { if (!i) red = above; seg.push(q); }
    });
    flush();
    const d = pointAt(pts, (time * 0.28 + phase * 0.31) % 1);
    b.sphere(d[0], d[1], d[2], 0.09, d[1] > roofY ? hex(OVER_ROOF) : hex(colour), { nokey: true });
  }
}
