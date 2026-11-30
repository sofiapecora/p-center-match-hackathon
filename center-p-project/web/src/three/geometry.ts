/* Geometry builder for the dependency-free canvas renderer. World: x along a hall, y up, z across. Metres. */
export type Vec = [number, number, number];
export type RGB = [number, number, number];
export type Colour = string | RGB | number[];

export interface FaceOptions { a?: number; layer?: number; ord?: number; cull?: boolean; flat?: boolean; emit?: boolean; nokey?: boolean; stroke?: Stroke; n?: Vec; ref?: Vec; sh?: boolean; rot0?: number; dash?: number[] | null; size?: number; tag?: boolean; pick?: boolean }
export interface Stroke { col: Colour; lw?: number; a?: number; dash?: number[] }
export interface Prim {
  p?: any; c?: Vec; n?: Vec; col: RGB; a: number; layer: number; ord?: number; cull?: boolean; flat?: boolean; emit?: boolean; key: string | null; stroke?: Stroke;
  sph?: boolean; r?: number; line?: boolean; lw?: number; dash?: number[] | null; txt?: string; size?: number; tag?: boolean; pick?: boolean;
}

export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a: Vec): Vec => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const hex = (h: Colour): RGB => (typeof h !== "string" ? (h as RGB) : [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
export const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const rgba = (c: RGB, a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const SHADOW_X = 0.49, SHADOW_Z = 0.35;

type P2 = [number, number];
function hull(input: P2[]): P2[] {
  const pts = input.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: P2[]) => { const out: P2[] = []; for (const p of list) { while (out.length >= 2 && cr(out[out.length - 2]!, out[out.length - 1]!, p) <= 0) out.pop(); out.push(p); } out.pop(); return out; };
  return half(pts).concat(half(pts.slice().reverse()));
}
const normalOf = (p: Vec[]) => norm(cross(sub(p[1]!, p[0]!), sub(p[2]!, p[0]!)));
export function centroid(p: Vec[]): Vec {
  const s = p.reduce((acc, q) => [acc[0] + q[0], acc[1] + q[1], acc[2] + q[2]] as Vec, [0, 0, 0] as Vec);
  return [s[0] / p.length, s[1] / p.length, s[2] / p.length];
}

export type Builder = ReturnType<typeof makeBuilder>;

/** `rotated` swaps the local axes so a footprint can be turned 90 degrees. */
export function makeBuilder(rotated: boolean, scaleY: number, alpha: number, key: string | null) {
  const out: Prim[] = [];
  let top = 0;
  const P = (x: number, y: number, z: number): Vec => (rotated ? [z, y * scaleY, x] : [x, y * scaleY, z]);
  const NV = (x: number, y: number, z: number): Vec => (rotated ? [z, y, x] : [x, y, z]);
  function add(pts: Vec[], col: Colour, o: FaceOptions = {}) {
    const f: Prim = { p: pts, col: hex(col), a: (o.a ?? 1) * alpha, layer: o.layer ?? 2, ord: o.ord ?? 0, cull: !!o.cull, flat: !!o.flat, emit: !!o.emit, key: o.nokey ? null : key, stroke: o.stroke, c: centroid(pts), pick: o.pick };
    if (o.n) f.n = norm(o.n);
    else if (o.ref) {
      let n = normalOf(pts);
      if (dot(n, sub(f.c!, o.ref)) < 0) n = [-n[0], -n[1], -n[2]];
      f.n = n;
    } else f.n = normalOf(pts);
    out.push(f);
  }
  function shadow(base: P2[], h: number) {
    if (h < 0.05) return;
    const pts = base.concat(base.map((p) => [p[0] + SHADOW_X * h, p[1] + SHADOW_Z * h] as P2));
    add(hull(pts).map((p) => [p[0], 0.012, p[1]] as Vec), [0, 0, 0], { layer: 1, ord: 1.5, flat: true, a: 0.25, nokey: true });
  }
  const flatShadow = (pts: Vec[], h: number) => shadow(pts.map((p) => [p[0], p[2]] as P2), h);

  const B = {
    out,
    get top() { return top; },
    P,
    box(x: number, y: number, z: number, dx: number, dy: number, dz: number, col: Colour, o: FaceOptions = {}) {
      const x1 = x + dx, y1 = y + dy, z1 = z + dz;
      const oo = { ...o, cull: true, ref: P(x + dx / 2, y + dy / 2, z + dz / 2) };
      add([P(x, y1, z), P(x1, y1, z), P(x1, y1, z1), P(x, y1, z1)], col, oo);
      add([P(x, y, z), P(x1, y, z), P(x1, y1, z), P(x, y1, z)], col, oo);
      add([P(x, y, z1), P(x1, y, z1), P(x1, y1, z1), P(x, y1, z1)], col, oo);
      add([P(x, y, z), P(x, y, z1), P(x, y1, z1), P(x, y1, z)], col, oo);
      add([P(x1, y, z), P(x1, y, z1), P(x1, y1, z1), P(x1, y1, z)], col, oo);
      if (y > 0.02) add([P(x, y, z), P(x1, y, z), P(x1, y, z1), P(x, y, z1)], col, oo);
      top = Math.max(top, y + dy);
      if (o.sh !== false && y < 0.02) flatShadow([P(x, 0, z), P(x1, 0, z), P(x1, 0, z1), P(x, 0, z1)], dy * scaleY);
    },
    prism(cx: number, cz: number, y: number, h: number, r: number, n: number, col: Colour, o: FaceOptions = {}) {
      const ring = (a: number) => Array.from({ length: n }, (_, i) => { const t = (i / n) * Math.PI * 2 + (o.rot0 || 0); return [cx + r * Math.cos(t), a, cz + r * Math.sin(t)] as Vec; });
      const b = ring(y), t = ring(y + h);
      const oo = { ...o, cull: true, ref: P(cx, y + h / 2, cz) };
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; add([P(...b[i]!), P(...b[j]!), P(...t[j]!), P(...t[i]!)], col, oo); }
      add(t.map((q) => P(...q)), col, oo);
      top = Math.max(top, y + h);
      if (o.sh !== false && y < 0.02) flatShadow(b.map((q) => P(...q)), h * scaleY);
    },
    cone(cx: number, cz: number, y: number, r: number, h: number, n: number, col: Colour, o: FaceOptions = {}) {
      const apex = P(cx, y + h, cz);
      const base = Array.from({ length: n }, (_, i) => { const t = (i / n) * Math.PI * 2; return P(cx + r * Math.cos(t), y, cz + r * Math.sin(t)); });
      for (let i = 0; i < n; i++) add([base[i]!, base[(i + 1) % n]!, apex], col, { ...o, cull: true, ref: P(cx, y + h / 3, cz) });
      top = Math.max(top, y + h);
      if (o.sh !== false && y < 0.02) flatShadow(base, h * scaleY);
    },
    /** Flat round face; normal in local axes, e.g. [-1,0,0]. */
    disc(cx: number, cy: number, cz: number, r: number, n: number, col: Colour, nl: Vec, o: FaceOptions = {}) {
      const pts = Array.from({ length: n }, (_, i) => { const t = (i / n) * Math.PI * 2; return Math.abs(nl[0]) > 0.5 ? P(cx, cy + r * Math.sin(t), cz + r * Math.cos(t)) : P(cx + r * Math.cos(t), cy, cz + r * Math.sin(t)); });
      add(pts, col, { ...o, cull: true, n: NV(...nl) });
    },
    quad(pts: Vec[], col: Colour, o: FaceOptions = {}) { add(pts.map((q) => P(...q)), col, o); },
    decal(pts2: P2[], y: number, col: Colour, o: FaceOptions = {}) { add(pts2.map((q) => P(q[0], y, q[1])), col, { layer: 1, flat: true, nokey: true, ord: 1.2, ...o }); },
    rect(x: number, z: number, dx: number, dz: number, y: number, col: Colour, o: FaceOptions = {}) { B.decal([[x, z], [x + dx, z], [x + dx, z + dz], [x, z + dz]], y, col, o); },
    disk(cx: number, cz: number, r: number, y: number, col: Colour, o: FaceOptions = {}) {
      B.decal(Array.from({ length: 24 }, (_, i) => { const t = (i / 24) * Math.PI * 2; return [cx + r * Math.cos(t), cz + r * Math.sin(t)] as P2; }), y, col, o);
    },
    sphere(cx: number, cy: number, cz: number, r: number, col: Colour, o: FaceOptions = {}) {
      out.push({ sph: true, c: P(cx, cy, cz), r: r * scaleY, col: hex(col), a: (o.a ?? 1) * alpha, key: o.nokey ? null : key, layer: 2 });
      top = Math.max(top, cy + r);
    },
    line(pts: Vec[], col: Colour, lw: number, o: FaceOptions = {}) {
      out.push({ line: true, p: pts.map((q) => P(...q)), col: hex(col), lw, dash: o.dash, a: (o.a ?? 1) * alpha, layer: o.layer ?? 3, ord: o.ord ?? 2, key: null });
    },
    /** `tag` draws the text in a square box. */
    text(x: number, y: number, z: number, txt: string, col: Colour, o: FaceOptions = {}) {
      out.push({ txt, p: P(x, y, z), col: hex(col), a: (o.a ?? 1) * alpha, size: o.size || 12, layer: 4, tag: o.tag, key: null });
    },
    person(x: number, z: number, shirt: Colour) {
      B.box(x - 0.11, 0, z - 0.08, 0.09, 0.82, 0.16, [128, 140, 160], { sh: false });
      B.box(x + 0.02, 0, z - 0.08, 0.09, 0.82, 0.16, [128, 140, 160], { sh: false });
      B.box(x - 0.17, 0.82, z - 0.1, 0.34, 0.6, 0.2, shirt, { sh: false });
      B.box(x - 0.23, 0.86, z - 0.06, 0.06, 0.5, 0.12, shirt, { sh: false });
      B.box(x + 0.17, 0.86, z - 0.06, 0.06, 0.5, 0.12, shirt, { sh: false });
      B.sphere(x, 1.62, z, 0.11, "#e8b48a");
      flatShadow([P(x - 0.2, 0, z - 0.12), P(x + 0.2, 0, z - 0.12), P(x + 0.2, 0, z + 0.12), P(x - 0.2, 0, z + 0.12)], 1.7 * scaleY);
    },
  };
  return B;
}

export function arcPoints(p0: Vec, p1: Vec, apex: number, n = 28): Vec[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t + 4 * (apex - (p0[1] + p1[1]) / 2) * t * (1 - t), p0[2] + (p1[2] - p0[2]) * t] as Vec;
  });
}
export function pointAt(pts: Vec[], u: number): Vec {
  const n = pts.length - 1, f = clamp(u, 0, 1) * n, i = Math.min(n - 1, Math.floor(f)), t = f - i, a = pts[i]!, b = pts[i + 1]!;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
