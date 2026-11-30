/* Draw a space's floor outline on a metre grid: start from a preset, drag corners, add or remove corners. */
import { useEffect, useRef, useState } from "react";
import { CELL, bounds, normalizeOutline, polygonArea, presetOutline, type Pt, type ShapePreset, type Zone } from "@cpm/shared";

const PRESETS: [ShapePreset, string][] = [["rectangle", "Rectangle"], ["L", "L-shape"], ["U", "U-shape"], ["T", "T-shape"]];
const snap = (v: number) => Math.max(0, Math.round(v / CELL) * CELL);
const fmt = (v: number) => (Math.round(v * 10) / 10).toString();

function crosses(p: Pt[]): boolean {
  const n = p.length;
  const side = (a: Pt, b: Pt, c: Pt) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const [a, b, c, d] = [p[i]!, p[(i + 1) % n]!, p[j]!, p[(j + 1) % n]!];
    if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
  }
  return false;
}

export function ShapeEditor({ zone, onSave, onClose }: { zone: Zone; onSave(outline: Pt[] | null): void; onClose(): void }) {
  const start = (): Pt[] => (zone.outline?.length ? zone.outline.map((q) => [...q] as Pt) : presetOutline("rectangle", zone.L || 40, zone.W || 20));
  const [pts, setPts] = useState<Pt[]>(start);
  const [size, setSize] = useState(() => { const b = bounds(start()); return { L: String(b.maxX - b.minX), W: String(b.maxY - b.minY) }; });
  const [sel, setSel] = useState<number | null>(null);
  const drag = useRef<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  const b = bounds(pts);
  // The canvas fits the shape with room to grow it: 6 m beyond the far walls, at least 10 m each way.
  const EX = Math.max(b.maxX, 10) + 6, EY = Math.max(b.maxY, 10) + 6, E = Math.max(EX, EY);
  const r = E * 0.014;
  const area = polygonArea(pts);
  const bad = crosses(pts);

  const toMetres = (e: React.PointerEvent | PointerEvent): Pt => {
    const m = svg.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return [Math.min(snap(p.x), 2000), Math.min(snap(p.y), 2000)];
  };
  const move = (e: React.PointerEvent) => {
    if (drag.current == null) return;
    const q = toMetres(e);
    setPts((p) => p.map((v, i) => (i === drag.current ? q : v)));
  };
  const grab = (i: number) => (e: React.PointerEvent) => { e.preventDefault(); svg.current!.setPointerCapture(e.pointerId); drag.current = i; setSel(i); };
  const insert = (i: number) => (e: React.PointerEvent) => {
    const a = pts[i]!, c = pts[(i + 1) % pts.length]!;
    setPts((p) => [...p.slice(0, i + 1), [snap((a[0] + c[0]) / 2), snap((a[1] + c[1]) / 2)], ...p.slice(i + 1)]);
    grab(i + 1)(e);
  };
  const remove = () => { if (sel == null || pts.length <= 3) return; setPts((p) => p.filter((_, i) => i !== sel)); setSel(null); };
  const preset = (kind: ShapePreset) => {
    const L = Number(size.L.replace(",", ".")), W = Number(size.W.replace(",", "."));
    if (L > 0 && W > 0) { setPts(presetOutline(kind, snap(L), snap(W))); setSel(null); }
  };

  // Arrow keys move the selected corner by one grid cell; Delete removes it.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (sel == null || (e.target as HTMLElement).tagName === "INPUT") return;
      const d: Record<string, Pt> = { ArrowLeft: [-CELL, 0], ArrowRight: [CELL, 0], ArrowUp: [0, -CELL], ArrowDown: [0, CELL] };
      if (d[e.key]) { e.preventDefault(); setPts((p) => p.map((v, i) => (i === sel ? [snap(v[0] + d[e.key]![0]), snap(v[1] + d[e.key]![1])] : v))); }
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const xs = Array.from({ length: Math.floor(EX) + 1 }, (_, i) => i), ys = Array.from({ length: Math.floor(EY) + 1 }, (_, i) => i);
  return (
    <div className="shape-editor">
      <p className="small dim">Drag a corner to move it, drag a small dot on a wall to add a corner. Corners snap to {CELL} m. Arrow keys move the selected corner, Delete removes it.</p>
      <div className="row">
        <label className="field">Length (m)<input value={size.L} inputMode="decimal" onChange={(e) => setSize({ ...size, L: e.target.value })} /></label>
        <label className="field">Width (m)<input value={size.W} inputMode="decimal" onChange={(e) => setSize({ ...size, W: e.target.value })} /></label>
        <div className="tabs" role="group" aria-label="Start from a shape">{PRESETS.map(([k, t]) => <button key={k} type="button" onClick={() => preset(k)}>{t}</button>)}</div>
      </div>
      <svg ref={svg} className="shape-canvas" viewBox={`-2 -2 ${EX + 2} ${EY + 2}`} onPointerMove={move} onPointerUp={() => { drag.current = null; }}
        role="img" aria-label={`Floor outline with ${pts.length} corners, ${fmt(area)} square metres`}>
        {xs.map((i) => <g key={`x${i}`}><line x1={i} x2={i} y1={0} y2={EY} className={i % 5 ? "g1" : "g5"} />{i % 5 === 0 && <text x={i} y={-0.6} fontSize={E * 0.022} textAnchor="middle">{i}</text>}</g>)}
        {ys.map((i) => <g key={`y${i}`}><line y1={i} y2={i} x1={0} x2={EX} className={i % 5 ? "g1" : "g5"} />{i % 5 === 0 && <text x={-0.6} y={i + E * 0.008} fontSize={E * 0.022} textAnchor="end">{i}</text>}</g>)}
        <polygon points={pts.map((p) => p.join(",")).join(" ")} className={bad ? "outline bad" : "outline"} />
        {pts.map((a, i) => {
          const c = pts[(i + 1) % pts.length]!, mx = (a[0] + c[0]) / 2, my = (a[1] + c[1]) / 2, len = Math.hypot(c[0] - a[0], c[1] - a[1]);
          return (
            <g key={`e${i}`}>
              {len >= 2 && <text x={mx} y={my} dy={-r * 1.6} fontSize={E * 0.024} textAnchor="middle" className="len">{fmt(len)} m</text>}
              <circle cx={mx} cy={my} r={r * 0.6} className="mid" onPointerDown={insert(i)} />
            </g>
          );
        })}
        {pts.map((p, i) => <circle key={`c${i}`} cx={p[0]} cy={p[1]} r={r} className={i === sel ? "corner sel" : "corner"} onPointerDown={grab(i)} />)}
      </svg>
      <p className="small">{pts.length} corners · {fmt(area)} m² · fits in {fmt(b.maxX - b.minX)} × {fmt(b.maxY - b.minY)} m</p>
      {bad && <p className="error-box" role="alert">Two walls cross. Move a corner so the outline does not cross itself.</p>}
      <div className="row">
        <button type="button" className="primary" disabled={bad || area <= 0} onClick={() => onSave(normalizeOutline(pts).outline)}>Save shape</button>
        <button type="button" onClick={remove} disabled={sel == null || pts.length <= 3}>Remove selected corner</button>
        {zone.outline && <button type="button" onClick={() => onSave(null)}>Use a plain rectangle</button>}
        <button type="button" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
