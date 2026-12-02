/* Port of reference/three_d_renderer.js: painter's-algorithm canvas renderer, no libraries.
   It holds no sport-specific code; equipment comes from the model registry. */
import { centroid, clamp, cross, dot, hex, makeBuilder, mix, norm, rgba, sub, type Prim, type RGB, type Stroke, type Vec } from "./geometry.ts";
import { getModel } from "./models/index.ts";
import type { Scene, SceneItem, SceneZone } from "./scene.ts";
import { pointInPolygon } from "@cpm/shared";

const FOV = (40 * Math.PI) / 180, NEAR = 0.3;
/** Drawn height of a planned building (its real height is not part of the input). */
const BUILDING_H = 5;
const LIGHT = norm([-0.42, 0.85, -0.3]);
const MONO = 'proxima-nova, Arial, Helvetica, sans-serif';
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

interface Cam { yaw: number; pitch: number; dist: number; t: Vec }
interface Hall { z: SceneZone; L: number; W: number; roof: number; x0: number; zStart: number; zFloor: number; zEnd: number; cacheKey: string; faces: Prim[] }
/** World-space floor outline of a non-rectangular hall (x along the hall, z across), scaled while sizes animate. */
function floorOutline(h: Hall): [number, number][] | null {
  const o = h.z.outline;
  if (!o || o.length < 3) return null;
  const sx = h.L / (h.z.L || 1), sz = h.W / (h.z.W || 1);
  return o.map(([x, y]) => [h.x0 + x * sx, h.zFloor + y * sz]);
}
interface Item { data: SceneItem; presence: number; target: number; x: number; y: number; cache: Prim[] | null; cacheKey: string; state: unknown; top: number; dx: number; dz: number; alpha: number }
type Screen = [number, number];
interface Hit { key: string; poly?: Screen[]; circle?: [number, number, number] }

export interface RendererEvents { onHover?(item: SceneItem | null): void; onPick?(item: SceneItem | null): void; onUserInput?(): void; onAutoChange?(auto: boolean): void }
export interface Renderer {
  setScene(scene: Scene): void;
  go(view: string): void;
  setAuto(auto: boolean): void;
  isAuto(): boolean;
  unpin(): void;
  destroy(): void;
}

export function createRenderer(canvas: HTMLCanvasElement, events: RendererEvents = {}): Renderer | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const css = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string): RGB => hex(css.getPropertyValue(name).trim() || fallback);
  const paper = token("--paper", "#D9DCC3"), ink = token("--ink", "#10211F"), slab = token("--slab", "#0E2220");
  // The stage is the dark slab, so floors and lines are mixed from the slab towards paper.
  const pal = { slab, paper, ink, floor: mix(slab, paper, 0.16), line: paper, mute: mix(slab, paper, 0.62), maybe: token("--maybe", "#E3A400"), no: token("--no", "#B3341B"), go: token("--go", "#C6F000"), alert: hex("#ff5a36") };
  const sportColour = (code: string): RGB => mix(token(`--${code}`, "#808080"), paper, 0.35);

  let W = 0, H = 0, dpr = 1, time = 0, last = 0, frameId = 0, auto = !reducedMotion, firstFit = true;
  let hover: string | null = null, pinned: string | null = null, hitsTop: Hit[] = [], hitsFloor: Hit[] = [];
  const cam: Cam = { yaw: -0.62, pitch: 0.5, dist: 100, t: [22, 1, 15] };
  let camAnim: { from: Cam; to: Cam; u: number } | null = null;
  let scene: Scene = { zones: [], items: [] };
  let halls: Hall[] = [];
  const items = new Map<string, Item>();
  const bounds = { maxL: 44, depth: 60 };

  function setScene(next: Scene) {
    scene = next;
    const wanted = new Set(next.items.map((i) => i.key));
    for (const data of next.items) {
      const it = items.get(data.key) ?? { data, presence: 0, target: 1, x: data.x, y: data.y, cache: null, cacheKey: "", state: null, top: 1, dx: 0, dz: 0, alpha: 0 };
      it.data = data;
      it.target = 1;
      items.set(data.key, it);
    }
    for (const [key, it] of items) if (!wanted.has(key)) it.target = 0;
  }

  /* ---- halls: sizes animate towards the site card values ---- */
  function syncHalls(dt: number) {
    const k = reducedMotion ? 1 : 1 - Math.exp(-dt * 7);
    const approach = (now: number, goal: number) => (Math.abs(now - goal) < 0.005 ? goal : now + (goal - now) * k);
    halls = scene.zones.map((z, i) => {
      const h = halls[i] ?? { z, L: z.L, W: z.W, roof: z.roof, x0: 0, zStart: 0, zFloor: 0, zEnd: 0, cacheKey: "", faces: [] };
      h.z = z; h.L = approach(h.L, z.L); h.W = approach(h.W, z.W); h.roof = approach(h.roof, z.roof);
      return h;
    });
    const maxL = Math.max(1, ...halls.map((h) => h.L));
    let zc = 0;
    for (const h of halls) {
      const before = h.z.standSides >= 1 ? 3 : 0, after = h.z.standSides >= 2 ? 3 : 0;
      h.x0 = (maxL - h.L) / 2; h.zStart = zc; h.zFloor = zc + before; h.zEnd = h.zFloor + h.W + after; zc = h.zEnd + 7;
    }
    bounds.maxL = maxL; bounds.depth = Math.max(1, zc - 7);
  }

  function buildHallStatic(h: Hall) {
    const key = [h.L.toFixed(2), h.W.toFixed(2), h.z.standSides, h.x0.toFixed(2), h.zFloor.toFixed(2), JSON.stringify(h.z.outline ?? null), JSON.stringify(h.z.buildings), JSON.stringify(h.z.sections)].join("|");
    if (h.cacheKey === key) return;
    h.cacheKey = key;
    const b = makeBuilder(false, 1, 1, null);
    const { x0, zFloor: zf } = h;
    const outline = floorOutline(h);
    if (outline) {
      // A non-rectangular space: the floor and its edge follow the drawn outline.
      b.decal(outline.map(([x, z]) => [x, z] as [number, number]), 0, pal.floor, { layer: 0.5, ord: 0.5 });
      b.line([...outline, outline[0]!].map(([x, z]) => [x, 0.01, z] as Vec), pal.line, 2, { layer: 1, ord: 0.7, a: 0.9 });
    } else {
      b.rect(x0, zf, h.L, h.W, 0, pal.floor, { layer: 0.5, ord: 0.5 });
      b.line([[x0, 0.01, zf], [x0 + h.L, 0.01, zf], [x0 + h.L, 0.01, zf + h.W], [x0, 0.01, zf + h.W], [x0, 0.01, zf]], pal.line, 2, { layer: 1, ord: 0.7, a: 0.9 });
    }
    const stand = (dir: -1 | 1, edge: number) => {
      const tiers = 6, depth = 0.5, segment = 6;
      for (let k = 0; k < tiers; k++) {
        const height = 0.45 * (k + 1), za = dir < 0 ? edge - depth * (k + 1) : edge + depth * k;
        for (let x = 0; x < h.L; x += segment) {
          const dx = Math.min(segment, h.L - x);
          b.box(x0 + x, 0, za, dx, height, depth, k % 2 ? mix(slab, paper, 0.28) : mix(slab, paper, 0.33), { sh: false });
          b.box(x0 + x, height, za + (dir < 0 ? 0.06 : 0.02), dx, 0.045, depth - 0.08, "#3f74b8", { sh: false });
        }
      }
      b.box(x0, 0, dir < 0 ? edge - 3.1 : edge + 3, h.L, 3.1, 0.1, mix(slab, paper, 0.22), { sh: false });
    };
    if (h.z.standSides >= 1) stand(-1, zf);
    if (h.z.standSides >= 2) stand(1, zf + h.W);
    // Sections of a divided space: their boundary on the floor (partition walls indoors, buffer strips outdoors).
    const sx = h.L / (h.z.L || 1), sz = h.W / (h.z.W || 1);
    for (const s of h.z.sections) {
      const ax = x0 + s.x * sx, az = zf + s.y * sz, bx = ax + s.l * sx, bz = az + s.w * sz;
      b.line([[ax, 0.03, az], [bx, 0.03, az], [bx, 0.03, bz], [ax, 0.03, bz], [ax, 0.03, az]], pal.mute, 1.4, { layer: 1, ord: 0.8, a: 0.9, dash: [8, 4, 2, 4] });
    }
    // Planned buildings: plain blocks, not matched. Their height is not known, so they are drawn low and flat-topped.
    for (const g of h.z.buildings) {
      b.box(x0 + g.x * sx, 0, zf + g.y * sz, g.l * sx, BUILDING_H, g.w * sz, mix(slab, paper, 0.42), {});
      b.text(x0 + (g.x + g.l / 2) * sx, BUILDING_H + 1, zf + (g.y + g.w / 2) * sz, `Building ${g.l} × ${g.w} m`, pal.line, { size: 13, tag: true });
    }
    h.faces = b.out;
  }

  /* ---- pieces ---- */
  function pieceFaces(it: Item, scale: number): Prim[] {
    const d = it.data, b = makeBuilder(d.rotated, scale, 1, d.key);
    it.state = getModel(d.code).build(b, { A: d.a, D: d.b }, d.variantKey);
    const col = sportColour(d.code);
    const outline = [b.P(0, 0.025, 0), b.P(d.a, 0.025, 0), b.P(d.a, 0.025, d.b), b.P(0, 0.025, d.b)];
    b.out.push({ p: outline, col, a: 0.16, layer: 1, ord: 1.1, flat: true, key: d.key, pick: true, stroke: { col, lw: 1.8, dash: [7, 5] }, c: centroid(outline), n: [0, 1, 0] });
    it.top = b.top;
    return b.out;
  }
  function stepItems(dt: number) {
    const k = reducedMotion ? 1 : 1 - Math.exp(-dt * 9);
    for (const [key, it] of items) {
      const speed = reducedMotion ? 1 : dt / (it.target ? 0.55 : 0.35);
      it.presence = clamp(it.presence + (it.target ? speed : -speed), 0, 1);
      it.x += (it.data.x - it.x) * k; it.y += (it.data.y - it.y) * k;
      if (Math.abs(it.data.x - it.x) < 0.003) it.x = it.data.x;
      if (Math.abs(it.data.y - it.y) < 0.003) it.y = it.data.y;
      if (!it.target && it.presence <= 0) { items.delete(key); if (pinned === key) { pinned = null; events.onPick?.(null); } if (hover === key) hover = null; }
    }
  }

  /* ---- camera ---- */
  let eye: Vec = [0, 0, 0], forward: Vec = [0, 0, -1], right: Vec = [1, 0, 0], up: Vec = [0, 1, 0], focal = 1;
  function setupCamera() {
    const cp = Math.cos(cam.pitch);
    eye = [cam.t[0] + cam.dist * cp * Math.sin(cam.yaw), cam.t[1] + cam.dist * Math.sin(cam.pitch), cam.t[2] + cam.dist * cp * Math.cos(cam.yaw)];
    forward = norm(sub(cam.t, eye)); right = norm(cross(forward, [0, 1, 0])); up = cross(right, forward);
    focal = H / 2 / Math.tan(FOV / 2);
  }
  const toView = (p: Vec, dx: number, dz: number): Vec => {
    const v: Vec = [p[0] + dx - eye[0], p[1] - eye[1], p[2] + dz - eye[2]];
    return [dot(v, right), dot(v, up), dot(v, forward)];
  };
  const toScreen = (v: Vec): Screen => [W / 2 + (v[0] / v[2]) * focal, H / 2 - (v[1] / v[2]) * focal];
  const crossing = (a: Vec, b: Vec): Vec => { const t = (NEAR - a[2]) / (b[2] - a[2]); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]; };
  function clipNear(v: Vec[]): Vec[] {
    const out: Vec[] = [];
    for (let i = 0; i < v.length; i++) {
      const a = v[i]!, b = v[(i + 1) % v.length]!, ia = a[2] >= NEAR, ib = b[2] >= NEAR;
      if (ia) out.push(a);
      if (ia !== ib) out.push(crossing(a, b));
    }
    return out;
  }
  function fitDistance(pitch: number) {
    const tv = Math.tan(FOV / 2), th = tv * (W / H || 1.5), R = Math.hypot(bounds.maxL, bounds.depth) / 2;
    return clamp((R / Math.min(tv, th)) * (pitch > 1 ? 0.8 : 0.92), 20, 400);
  }
  function preset(name: string): Cam {
    syncHalls(0);
    const hall = (i: number) => halls[i] ?? halls[0];
    if (name === "top") {
      const tv = Math.tan(FOV / 2), th = tv * (W / H || 1.5);
      return { yaw: 0, pitch: 1.5, dist: Math.max(bounds.depth / (2 * tv), bounds.maxL / (2 * th)) * 1.12, t: [bounds.maxL / 2, 0, bounds.depth / 2] };
    }
    const match = /^(inside|stands):(\d+)$/.exec(name);
    const h = match ? hall(Number(match[2])) : undefined;
    if (h && match![1] === "inside") {
      const tx = h.x0 + h.L * 0.62, ex = h.x0 + 1.4;
      return { yaw: -Math.PI / 2, pitch: 0.07, dist: tx - ex, t: [tx, 0.55, h.zFloor + h.W / 2] };
    }
    if (h) {
      const d = h.W / 2 + 2.4;
      return { yaw: h.z.standSides >= 1 ? Math.PI : 0, pitch: Math.asin(clamp(3.9 / d, 0, 0.9)), dist: d, t: [h.x0 + h.L * 0.5, 0.8, h.zFloor + h.W / 2] };
    }
    return { yaw: -0.5, pitch: 0.8, dist: fitDistance(0.8) * 1.18, t: [bounds.maxL / 2, 0, bounds.depth / 2] };
  }
  function setAuto(next: boolean) { if (auto !== next) { auto = next; events.onAutoChange?.(auto); } if (next) camAnim = null; }
  function go(name: string) {
    const to = preset(name);
    setAuto(false);
    if (reducedMotion) { Object.assign(cam, to); return; }
    const turn = Math.atan2(Math.sin(to.yaw - cam.yaw), Math.cos(to.yaw - cam.yaw));
    camAnim = { from: { ...cam, t: [...cam.t] as Vec }, to: { ...to, yaw: cam.yaw + turn }, u: 0 };
  }
  function stepCamera(dt: number) {
    if (camAnim) {
      camAnim.u = Math.min(1, camAnim.u + dt / 0.95);
      const e = easeInOut(camAnim.u), f = camAnim.from, t = camAnim.to;
      cam.yaw = f.yaw + (t.yaw - f.yaw) * e; cam.pitch = f.pitch + (t.pitch - f.pitch) * e; cam.dist = f.dist + (t.dist - f.dist) * e;
      cam.t = [0, 1, 2].map((i) => f.t[i]! + (t.t[i]! - f.t[i]!) * e) as Vec;
      if (camAnim.u >= 1) camAnim = null;
    } else if (auto) cam.yaw += dt * 0.12;
  }

  /* ---- requirement markers: how tall each sport needs the room, from the record gates ---- */
  function markers(it: Item, h: Hall, alpha: number): Prim[] {
    const d = it.data, b = makeBuilder(d.rotated, 1, alpha, null);
    const known = d.needs.filter((n) => n.value != null).sort((a, c) => a.value! - c.value!);
    const col = sportColour(d.code), px = d.a + 0.7, active = hover === d.key || pinned === d.key;
    // Kept quiet: a sport's ceiling ruler shows only when it is hovered or picked, or when a need is above the ceiling.
    const over = known.some((n) => h.z.ceilingKnown && n.value! > h.roof + 0.001);
    if (known.length && (active || over)) {
      b.line([[px, 0, 0], [px, known.at(-1)!.value!, 0]], col, 1.6, { dash: [4, 3] });
      for (const n of known) {
        const bad = h.z.ceilingKnown && n.value! > h.roof + 0.001, c = bad ? pal.alert : col;
        b.line([[px - 0.3, n.value!, 0], [px + 0.3, n.value!, 0]], c, bad ? 3.2 : 2.4);
        if (bad || active) b.text(px + 0.5, n.value!, 0, `${n.strength === "hard" ? "needs" : "better with"} ${n.value} m${bad ? `, hall has ${h.roof.toFixed(1)}` : ""}`, c, { size: 13, tag: true });
      }
    } else if (d.needs.length && active) b.text(px + 0.4, 2.2, 0, "ceiling need not published", pal.maybe, { size: 13, tag: true });
    return b.out;
  }

  /* ---- draw ---- */
  interface Entry { f: Prim; dx: number; dz: number; it: Item | null }
  function strokePoly(pts: Screen[]) { ctx!.beginPath(); ctx!.moveTo(pts[0]![0], pts[0]![1]); for (let i = 1; i < pts.length; i++) ctx!.lineTo(pts[i]![0], pts[i]![1]); ctx!.closePath(); }
  function drawLine(view: Vec[], f: Prim, am: number) {
    ctx!.beginPath();
    let any = false;
    for (let i = 0; i < view.length - 1; i++) {
      let a = view[i]!, b = view[i + 1]!;
      if (a[2] < NEAR && b[2] < NEAR) continue;
      if (a[2] < NEAR) a = crossing(a, b); else if (b[2] < NEAR) b = crossing(a, b);
      const p = toScreen(a), q = toScreen(b);
      ctx!.moveTo(p[0], p[1]); ctx!.lineTo(q[0], q[1]); any = true;
    }
    if (!any) return;
    ctx!.setLineDash(f.dash || []); ctx!.strokeStyle = rgba(f.col, f.a * am); ctx!.lineWidth = f.lw!; ctx!.stroke(); ctx!.setLineDash([]);
  }
  const outlineStroke = (s: Stroke, a: number) => rgba(hex(s.col), a);

  function draw() {
    const rect = canvas.getBoundingClientRect();
    const nw = Math.max(1, Math.round(rect.width)), nh = Math.max(1, Math.round(rect.height)), nd = Math.min(2, window.devicePixelRatio || 1);
    if (nw !== W || nh !== H || nd !== dpr) {
      W = nw; H = nh; dpr = nd; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      if (firstFit && scene.zones.length) { firstFit = false; Object.assign(cam, preset("overview")); }
    }
    const c = ctx!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = rgba(pal.slab, 1);
    c.fillRect(0, 0, W, H);
    if (firstFit && scene.zones.length) { firstFit = false; Object.assign(cam, preset("overview")); }
    setupCamera();

    const list: Entry[] = [];
    for (const h of halls) {
      buildHallStatic(h);
      for (const f of h.faces) list.push({ f, dx: 0, dz: 0, it: null });
      const { x0, zStart: zs, zEnd: ze, L } = h, Y = h.roof, b = makeBuilder(false, 1, 1, null);
      const outline = floorOutline(h);
      if (h.z.open) {
        // Open ground: only the boundary on the ground, no walls and no roof.
        const edge: Vec[] = outline ? [...outline, outline[0]!].map(([x, z]) => [x, 0.02, z] as Vec) : [[x0, 0.02, zs], [x0 + L, 0.02, zs], [x0 + L, 0.02, ze], [x0, 0.02, ze], [x0, 0.02, zs]];
        b.line(edge, pal.line, 1.6, { a: 0.7 });
      } else if (outline) {
        // Walls along every edge of the outline; only those facing away from the camera are drawn, as for a box.
        const n = outline.length;
        for (let i = 0; i < n; i++) {
          const [ax, az] = outline[i]!, [bx, bz] = outline[(i + 1) % n]!;
          let nx = bz - az, nz = -(bx - ax);
          const len = Math.hypot(nx, nz) || 1; nx /= len; nz /= len;
          if (pointInPolygon(outline, (ax + bx) / 2 + nx * 0.05, (az + bz) / 2 + nz * 0.05)) { nx = -nx; nz = -nz; }
          const mid: Vec = [(ax + bx) / 2, Y / 2, (az + bz) / 2];
          if (dot([nx, 0, nz], sub(eye, mid)) < 0) b.quad([[ax, 0, az], [bx, 0, bz], [bx, Y, bz], [ax, Y, az]], pal.line, { layer: 0, a: 0.07, flat: true, nokey: true, stroke: { col: pal.line, lw: 1, a: 0.25 } });
          b.line([[ax, 0, az], [ax, Y, az]], pal.line, 1, { a: 0.35 });
        }
        b.line([...outline, outline[0]!].map(([x, z]) => [x, Y, z] as Vec), pal.line, 1.6, { a: h.z.ceilingKnown ? 0.7 : 0.25, dash: h.z.ceilingKnown ? null : [6, 6] });
      } else {
      // Walls that face away from the camera, as a faint backdrop.
      const walls: [Vec, Vec, Vec, Vec, Vec][] = [
        [[x0, 0, zs], [x0 + L, 0, zs], [x0 + L, Y, zs], [x0, Y, zs], [0, 0, -1]], [[x0, 0, ze], [x0 + L, 0, ze], [x0 + L, Y, ze], [x0, Y, ze], [0, 0, 1]],
        [[x0, 0, zs], [x0, 0, ze], [x0, Y, ze], [x0, Y, zs], [-1, 0, 0]], [[x0 + L, 0, zs], [x0 + L, 0, ze], [x0 + L, Y, ze], [x0 + L, Y, zs], [1, 0, 0]],
      ];
      for (const [p0, p1, p2, p3, n] of walls) {
        const mid: Vec = [(p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2, (p0[2] + p2[2]) / 2];
        if (dot(n, sub(eye, mid)) < 0) b.quad([p0, p1, p2, p3], pal.line, { layer: 0, a: 0.07, flat: true, nokey: true, stroke: { col: pal.line, lw: 1, a: 0.25 } });
      }
      b.line([[x0, Y, zs], [x0 + L, Y, zs], [x0 + L, Y, ze], [x0, Y, ze], [x0, Y, zs]], pal.line, 1.6, { a: h.z.ceilingKnown ? 0.7 : 0.25, dash: h.z.ceilingKnown ? null : [6, 6] });
      for (const [x, z] of [[x0, zs], [x0 + L, zs], [x0 + L, ze], [x0, ze]] as const) b.line([[x, 0, z], [x, Y, z]], pal.line, 1, { a: 0.35 });
      }
      const zf = h.zFloor;
      if (h.z.open) b.text(x0 - 1.6, 1, zf, `${h.z.name} · open air`, pal.line, { size: 14, tag: true });
      else {
        b.line([[x0 - 1.6, 0, zf], [x0 - 1.6, Y, zf]], pal.line, 2, { a: 0.9 });
        b.line([[x0 - 2.1, Y, zf], [x0 - 1.1, Y, zf]], pal.line, 2, { a: 0.9 });
        b.line([[x0 - 2.1, 0, zf], [x0 - 1.1, 0, zf]], pal.line, 2, { a: 0.9 });
        b.text(x0 - 1.6, Y / 2, zf, `${h.z.name} · ${h.z.ceilingKnown ? `${h.roof.toFixed(1)} m` : "height unknown"}`, pal.line, { size: 14, tag: true });
      }
      const metres = (v: number) => `${v.toFixed(v % 1 ? 1 : 0)} m`;
      b.text(x0 + L / 2, 0.05, ze + 0.9, metres(h.L), pal.mute, { size: 14 });
      b.text(x0 + L + 1.6, 0.05, zf + h.W / 2, metres(h.W), pal.mute, { size: 14 });
      for (const f of b.out) list.push({ f, dx: 0, dz: 0, it: null });
    }
    for (let i = 0; i < halls.length - 1; i++) {
      const z0 = halls[i]!.zEnd + 0.6, z1 = halls[i + 1]!.zStart - 0.6, b = makeBuilder(false, 1, 1, null);
      b.rect(bounds.maxL * 0.12, z0, bounds.maxL * 0.76, z1 - z0, 0.01, pal.line, { a: 0.07, ord: 0.9 });
      for (const f of b.out) list.push({ f, dx: 0, dz: 0, it: null });
    }
    for (const it of items.values()) {
      const d = it.data, h = halls[d.zoneIndex];
      if (!h) continue;
      const s = reducedMotion ? 1 : easeOut(it.presence);
      const alpha = clamp(it.presence * 1.7, 0, 1) * (d.ghost ? 0.55 : 1);
      const cacheKey = [d.code, d.variantKey, d.rotated].join("|");
      let faces: Prim[];
      if (it.presence >= 1) {
        if (!it.cache || it.cacheKey !== cacheKey) { it.cache = pieceFaces(it, 1); it.cacheKey = cacheKey; }
        faces = it.cache;
      } else { it.cache = null; faces = pieceFaces(it, Math.max(s, 0.02)); }
      const dx = h.x0 + it.x, dz = h.zFloor + it.y;
      it.dx = dx; it.dz = dz; it.alpha = alpha;
      const moving = makeBuilder(d.rotated, 1, 1, d.key);
      getModel(d.code).dynamic?.(moving, { time, roofY: h.z.ceilingKnown && !h.z.open ? h.roof : Infinity, dims: { A: d.a, D: d.b }, variantKey: d.variantKey, state: it.state });
      for (const f of faces) list.push({ f, dx, dz, it });
      for (const f of moving.out) list.push({ f, dx, dz, it });
      for (const f of markers(it, h, alpha)) list.push({ f, dx, dz, it });
    }

    /* project and sort */
    const backdrop: { pts: Screen[]; f: Prim; am: number }[] = [];
    const floor: { pts: Screen[]; f: Prim; am: number; hot: boolean }[] = [];
    const floorLines: { v: Vec[]; f: Prim; am: number }[] = [], overLines: typeof floorLines = [];
    const solid: ({ dep: number; f: Prim; am: number } & ({ sphere: [number, number, number] } | { pts: Screen[]; k: number }))[] = [];
    const labels: { q: Screen; f: Prim; am: number; dep: number }[] = [];
    for (const { f, dx, dz, it } of list) {
      const am = it ? it.alpha : 1, hot = !!f.key && hover === f.key;
      if (f.sph) {
        const v = toView(f.c!, dx, dz);
        if (v[2] < NEAR) continue;
        const q = toScreen(v), radius = (f.r! / v[2]) * focal;
        if (radius < 0.5 || q[0] < -50 || q[0] > W + 50 || q[1] < -50 || q[1] > H + 50) continue;
        solid.push({ dep: dot(v, v), sphere: [q[0], q[1], radius], f, am });
        continue;
      }
      if (f.txt) { const v = toView(f.p, dx, dz); if (v[2] >= NEAR) labels.push({ q: toScreen(v), f, am, dep: v[2] }); continue; }
      if (f.line) { (f.layer <= 1 ? floorLines : overLines).push({ v: (f.p as Vec[]).map((p) => toView(p, dx, dz)), f, am }); continue; }
      const middle: Vec = [f.c![0] + dx, f.c![1], f.c![2] + dz];
      if (f.cull && dot(f.n!, sub(eye, middle)) <= 0) continue;
      let view = (f.p as Vec[]).map((p) => toView(p, dx, dz));
      if (view.some((q) => q[2] < NEAR)) { view = clipNear(view); if (view.length < 3) continue; }
      const pts = view.map(toScreen);
      if (f.layer === 0) { backdrop.push({ pts, f, am }); continue; }
      if (f.layer <= 1) { floor.push({ pts, f, am, hot }); continue; }
      const from = sub(middle, eye);
      let k = 1;
      if (!f.flat && !f.emit) { const d = dot(f.n!, LIGHT); k = f.cull ? 0.6 + 0.55 * Math.max(0, d) : 0.62 + 0.45 * Math.abs(d); }
      solid.push({ dep: dot(from, from), pts, k: k + (hot ? 0.14 : 0), f, am });
    }
    floor.sort((a, b) => (a.f.ord ?? 0) - (b.f.ord ?? 0));
    solid.sort((a, b) => b.dep - a.dep);
    hitsTop = []; hitsFloor = [];

    for (const r of backdrop) {
      strokePoly(r.pts); c.fillStyle = rgba(r.f.col, r.f.a * r.am); c.fill();
      if (r.f.stroke) { c.strokeStyle = outlineStroke(r.f.stroke, r.f.stroke.a ?? 1); c.lineWidth = r.f.stroke.lw ?? 1; c.stroke(); }
    }
    for (const r of floor) {
      strokePoly(r.pts); c.fillStyle = rgba(r.f.col, r.f.pick && r.hot ? 0.34 : r.f.a * r.am); c.fill();
      if (r.f.stroke) { c.setLineDash(r.f.stroke.dash || []); c.strokeStyle = outlineStroke(r.f.stroke, Math.min(1, r.am * 1.4 + 0.2)); c.lineWidth = r.hot ? 3 : r.f.stroke.lw ?? 1; c.stroke(); c.setLineDash([]); }
      if (r.f.pick) hitsFloor.push({ key: r.f.key!, poly: r.pts });
    }
    for (const l of floorLines) drawLine(l.v, l.f, l.am);
    const fog = (dep: number) => clamp((Math.sqrt(dep) - cam.dist * 0.9) / (cam.dist * 1.3), 0, 0.45);
    for (const r of solid) {
      const f = r.f, fg = fog(r.dep);
      if ("sphere" in r) {
        // Flat two-tone sphere: a disc with a lighter offset disc.
        const [x, y, radius] = r.sphere, base = mix(f.col, pal.slab, fg);
        c.fillStyle = rgba(base, f.a * r.am); c.beginPath(); c.arc(x, y, radius, 0, 7); c.fill();
        if (radius > 2) { c.fillStyle = rgba(mix(base, [255, 255, 255], 0.35), f.a * r.am); c.beginPath(); c.arc(x - radius * 0.25, y - radius * 0.25, radius * 0.45, 0, 7); c.fill(); }
        if (f.key) hitsTop.push({ key: f.key, circle: [x, y, Math.max(radius, 3)] });
        continue;
      }
      const lit = f.emit ? f.col : (f.col.map((v) => clamp(v * r.k, 0, 255)) as RGB), col = mix(lit, pal.slab, fg);
      strokePoly(r.pts); c.fillStyle = rgba(col, f.a * r.am); c.fill();
      if (f.a * r.am > 0.5) { c.strokeStyle = rgba(mix(col, [0, 0, 0], 0.35), 0.55 * r.am); c.lineWidth = 0.6; c.stroke(); }
      if (f.key && f.a >= 0.5) hitsTop.push({ key: f.key, poly: r.pts });
    }
    for (const l of overLines) drawLine(l.v, l.f, l.am);

    /* labels: square boxes, mono type */
    c.textBaseline = "middle"; c.textAlign = "center";
    // Boxes already taken, so that later name plates move out of the way.
    const plates: [number, number, number, number][] = [];
    labels.sort((a, b) => b.dep - a.dep);
    for (const { q, f, am } of labels) {
      const size = f.size ?? 12, alpha = f.a * am;
      c.font = `500 ${size}px ${MONO}`;
      const width = c.measureText(f.txt!).width;
      const x = f.tag ? clamp(q[0], width / 2 + 10, W - width / 2 - 10) : q[0];
      if (alpha <= 0.02 || x < -200 || x > W + 200) continue;
      if (f.tag) {
        const bw = width + 12, bh = size + 9;
        c.fillStyle = rgba(pal.slab, 0.92 * alpha); c.fillRect(x - bw / 2, q[1] - bh / 2, bw, bh);
        c.strokeStyle = rgba(f.col, alpha); c.lineWidth = 1.5; c.strokeRect(x - bw / 2, q[1] - bh / 2, bw, bh);
        plates.push([x - bw / 2, q[1] - bh / 2, bw, bh]);
      } else { c.lineWidth = 3.5; c.strokeStyle = rgba(pal.slab, 0.85 * alpha); c.strokeText(f.txt!, x, q[1]); }
      c.fillStyle = rgba(f.tag ? pal.paper : f.col, alpha); c.fillText(f.txt!, x, q[1] + 0.5);
    }
    /* name plate per piece: sport colour bar, name, size, verdict mark */
    for (const it of items.values()) {
      const d = it.data;
      if (it.alpha < 0.3 || !halls[d.zoneIndex]) continue;
      const v = toView([(d.rotated ? d.b : d.a) / 2, (it.top || 1) + 0.9, (d.rotated ? d.a : d.b) / 2], it.dx, it.dz);
      if (v[2] < NEAR) continue;
      const q = toScreen(v), mark = d.verdict === "WI" ? "OK?" : d.verdict === "MI" ? "?" : "NO";
      const hotPlate = hover === d.key || pinned === d.key;
      // One plate per sport and hall ("5 × Pool and billiards"); other units only when pointed at.
      if (d.unit > 0 && !hotPlate) continue;
      const name = d.units > 1 && !hotPlate ? `${d.units} × ${d.name}` : d.name;
      const label = hotPlate && W >= 560 ? `${name}  ${d.l} × ${d.w} m` : name;
      c.font = `600 12px ${MONO}`;
      const bw = c.measureText(label).width + 20 + 34, bh = 24;
      let x = clamp(q[0] - bw / 2, 2, Math.max(2, W - bw - 2)), y = q[1] - bh / 2;
      // Move a plate up when it would cover another one.
      for (let tries = 0; tries < 6 && plates.some((p) => x < p[0] + p[2] && x + bw > p[0] && y < p[1] + p[3] && y + bh > p[1]); tries++) y -= bh + 3;
      plates.push([x, y, bw, bh]);
      const alpha = d.ghost ? 0.92 : 1, hot = hover === d.key || pinned === d.key;
      c.fillStyle = rgba(pal.paper, alpha); c.fillRect(x, y, bw, bh);
      c.fillStyle = rgba(sportColour(d.code), alpha); c.fillRect(x, y, 6, bh);
      c.setLineDash(d.ghost ? [4, 3] : []); c.strokeStyle = rgba(pal.ink, hot ? 1 : 0.35); c.lineWidth = hot ? 2.5 : 1; c.strokeRect(x, y, bw, bh); c.setLineDash([]);
      c.textAlign = "left"; c.fillStyle = rgba(pal.ink, 1); c.fillText(label, x + 13, y + bh / 2 + 0.5);
      c.fillStyle = rgba(d.verdict === "WI" ? pal.go : d.verdict === "MI" ? pal.maybe : pal.no, 1); c.fillRect(x + bw - 30, y + 3, 27, bh - 6);
      c.textAlign = "center"; c.fillStyle = rgba(d.verdict === "NS" ? pal.paper : pal.ink, 1); c.fillText(mark, x + bw - 16.5, y + bh / 2 + 0.5);
      hitsTop.push({ key: d.key, poly: [[x, y], [x + bw, y], [x + bw, y + bh], [x, y + bh]] });
    }
  }

  /* ---- interaction ---- */
  const inside = (x: number, y: number, p: Screen[]) => {
    let hit = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i]![1] > y !== p[j]![1] > y && x < ((p[j]![0] - p[i]![0]) * (y - p[i]![1])) / (p[j]![1] - p[i]![1]) + p[i]![0]) hit = !hit;
    return hit;
  };
  function pick(x: number, y: number): string | null {
    for (let i = hitsTop.length - 1; i >= 0; i--) { const h = hitsTop[i]!; if (h.circle ? Math.hypot(x - h.circle[0], y - h.circle[1]) <= h.circle[2] : inside(x, y, h.poly!)) return h.key; }
    for (let i = hitsFloor.length - 1; i >= 0; i--) if (inside(x, y, hitsFloor[i]!.poly!)) return hitsFloor[i]!.key;
    return null;
  }
  const itemData = (key: string | null) => (key ? items.get(key)?.data ?? null : null);
  const userInput = () => { setAuto(false); camAnim = null; events.onUserInput?.(); };
  const pointers = new Map<number, { x: number; y: number }>();
  let drag: { x: number; y: number; moved: number; pan: boolean; pinch: number } | null = null;
  const pinchSize = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a!.x - b!.x, a!.y - b!.y); };
  const abort = new AbortController();
  const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts: AddEventListenerOptions = {}) => canvas.addEventListener(type, fn as EventListener, { signal: abort.signal, ...opts });

  on("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    drag = { x: e.offsetX, y: e.offsetY, moved: 0, pan: e.shiftKey || e.button === 2, pinch: pointers.size === 2 ? pinchSize() : 0 };
    userInput();
  });
  on("pointermove", (e) => {
    const p = pointers.get(e.pointerId);
    if (p && drag) {
      p.x = e.offsetX; p.y = e.offsetY;
      if (pointers.size === 2) { const size = pinchSize(); if (drag.pinch) cam.dist = clamp((cam.dist * drag.pinch) / size, 6, 400); drag.pinch = size; drag.moved = 99; return; }
      const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy); drag.x = e.offsetX; drag.y = e.offsetY;
      if (drag.pan) {
        const k = cam.dist / focal, ahead = norm([forward[0], 0, forward[2]]);
        cam.t = [cam.t[0] - right[0] * dx * k + ahead[0] * dy * k, cam.t[1], cam.t[2] - right[2] * dx * k + ahead[2] * dy * k];
      } else { cam.yaw -= dx * 0.0065; cam.pitch = clamp(cam.pitch + dy * 0.0055, 0.02, 1.52); }
      return;
    }
    if (e.pointerType === "touch") return;
    const key = pick(e.offsetX, e.offsetY);
    if (key !== hover) { hover = key; canvas.style.cursor = key ? "pointer" : "grab"; events.onHover?.(itemData(key)); }
  });
  const endPointer = (e: PointerEvent) => {
    const was = pointers.delete(e.pointerId);
    if (!was || !drag) return;
    if (drag.moved < 5 && !pointers.size) { pinned = pick(e.offsetX, e.offsetY); hover = pinned; events.onPick?.(itemData(pinned)); }
    if (!pointers.size) drag = null;
  };
  on("pointerup", endPointer);
  on("pointercancel", endPointer);
  on("pointerleave", () => { if (!drag) { hover = null; events.onHover?.(null); } });
  on("wheel", (e) => { e.preventDefault(); userInput(); cam.dist = clamp(cam.dist * Math.exp(e.deltaY * 0.0012), 6, 400); }, { passive: false });
  on("contextmenu", (e) => e.preventDefault());
  on("dblclick", () => go("overview"));
  on("keydown", (e) => {
    const moves: Record<string, () => void> = {
      ArrowLeft: () => (cam.yaw += 0.08), ArrowRight: () => (cam.yaw -= 0.08),
      ArrowUp: () => (cam.pitch = clamp(cam.pitch + 0.06, 0.02, 1.52)), ArrowDown: () => (cam.pitch = clamp(cam.pitch - 0.06, 0.02, 1.52)),
      "+": () => (cam.dist = clamp(cam.dist * 0.9, 6, 400)), "=": () => (cam.dist = clamp(cam.dist * 0.9, 6, 400)),
      "-": () => (cam.dist = clamp(cam.dist / 0.9, 6, 400)), "0": () => go("overview"),
    };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault(); userInput(); move();
  });

  function frame(ts: number) {
    const dt = Math.min(0.05, (ts - last) / 1000 || 0.016);
    last = ts;
    time += reducedMotion ? 0 : dt;
    syncHalls(dt); stepItems(dt); stepCamera(dt); draw();
    frameId = requestAnimationFrame(frame);
  }
  frameId = requestAnimationFrame(frame);

  return {
    setScene, go, setAuto, isAuto: () => auto,
    unpin: () => { pinned = null; hover = null; },
    destroy: () => { cancelAnimationFrame(frameId); abort.abort(); },
  };
}
