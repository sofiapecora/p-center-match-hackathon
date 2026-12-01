import { useEffect, useRef, useState } from "react";
import { zoneArea, type EngineResult } from "@cpm/shared";
import { useData } from "./common.tsx";

const MARGIN = 14, STAND = 3;

/** 2D floor fitting. Same engine result as the 3D model. */
export function FootprintPlan({ result, slot, width }: { result: EngineResult; slot: number; width?: number }) {
  const { data } = useData();
  // Draw at the container's real width so that labels stay readable on a phone.
  const wrap = useRef<HTMLDivElement>(null);
  const [measured, setWidth] = useState(760);
  const WIDTH = width ?? measured;
  useEffect(() => {
    if (width) return; // a fixed width, e.g. in the printed report, which is hidden on screen
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(300, Math.floor(entry!.contentRect.width))));
    observer.observe(wrap.current!);
    return () => observer.disconnect();
  }, [width]);
  const zones = result.plan.halls.map((h) => result.zones.find((z) => z.id === h.zoneId)!);
  const k = (WIDTH - 2 * MARGIN) / Math.max(...zones.map((z) => z.L!));
  let y = 8;
  const drawn = result.plan.halls.map((hall, i) => {
    const z = zones[i]!, top = y, floor = top + 24 + (z.stand_sides >= 1 ? STAND * k : 0);
    const end = floor + z.W! * k + (z.stand_sides >= 2 ? STAND * k : 0);
    y = end + 36;
    const pieces = [...hall.fixed.map((p) => ({ ...p, fixed: true })), ...(hall.slots[slot] ?? []).map((p) => ({ ...p, fixed: false }))];
    const fw = z.L! * k, fh = z.W! * k;
    const ticks = Array.from({ length: Math.floor(z.L! / 5) + 1 }, (_, t) => t * 5);
    return (
      <g key={z.id}>
        <text x={MARGIN} y={top + 15} fontSize={WIDTH < 500 ? 12 : 15} fontWeight="600">{z.name} · {z.L} × {z.W} m{z.outline && z.outline.length >= 3 ? ` outer, ${Math.round(zoneArea(z)!)} m² shaped` : ""} · ceiling {z.ceiling ?? "unknown"}{z.ceiling != null ? " m" : ""}</text>
        {z.stand_sides >= 1 && <><rect x={MARGIN} y={top + 24} width={fw} height={STAND * k} fill="url(#stand)" stroke="var(--ink)" /><text x={MARGIN + 6} y={top + 24 + (STAND * k) / 2 + 4} fontSize="12">Fixed stands</text></>}
        {z.stand_sides >= 2 && <rect x={MARGIN} y={floor + fh} width={fw} height={STAND * k} fill="url(#stand)" stroke="var(--ink)" />}
        {z.outline && z.outline.length >= 3
          ? <polygon points={z.outline.map(([x, yy]) => `${MARGIN + x * k},${floor + yy * k}`).join(" ")} fill="var(--paper-3)" stroke="var(--ink)" strokeWidth="2" />
          : <rect x={MARGIN} y={floor} width={fw} height={fh} fill="var(--paper-3)" stroke="var(--ink)" strokeWidth="2" />}
        {/* dimension line with a tick every 5 m */}
        <line x1={MARGIN} x2={MARGIN + fw} y1={end + 10} y2={end + 10} stroke="var(--ink)" />
        {ticks.map((m) => <g key={m}><line x1={MARGIN + m * k} x2={MARGIN + m * k} y1={end + 6} y2={end + 14} stroke="var(--ink)" /><text x={MARGIN + m * k} y={end + 26} fontSize="11" textAnchor="middle">{m}</text></g>)}
        {pieces.map((p, i) => {
          const px = MARGIN + p.x * k, py = floor + p.y * k, pw = p.l * k, ph = p.w * k;
          const ifAllowed = p.fixed && result.options.permanentAllowed === "unknown";
          const name = data.sports[p.c]?.name ?? p.c, big = pw > name.length * 9 + 16 && pw > 130 && ph > 46;
          return (
            <g key={`${p.c}-${i}`}>
              <rect x={px} y={py} width={pw} height={ph} fill={`var(--${p.c}, var(--ink-2))`} fillOpacity={ifAllowed ? 0.08 : 0.24} stroke={`var(--${p.c}, var(--ink-2))`} strokeWidth="3" strokeDasharray={ifAllowed ? "8 5" : undefined} />
              <text x={px + pw / 2} y={py + ph / 2 + (big ? -3 : 4)} fontSize={big ? 15 : 13} fontWeight="600" textAnchor="middle">{big ? name : name.split(" ")[0]}</text>
              {big && <text x={px + pw / 2} y={py + ph / 2 + 16} fontSize="12" textAnchor="middle">{p.l} × {p.w} m{ifAllowed ? " · if allowed" : ""}</text>}
            </g>
          );
        })}
        {!pieces.length && <text x={MARGIN + fw / 2} y={floor + fh / 2} fontSize="14" textAnchor="middle" fill="var(--ink-2)">Free in this slot</text>}
      </g>
    );
  });
  return (
    <div className="plan-wrap" ref={wrap}>
      <svg viewBox={`0 0 ${WIDTH} ${y}`} role="img" aria-label={describePlan(result, slot, (c) => data.sports[c]?.name ?? c, data.config.slot_names[slot] ?? "")}>
        <defs><pattern id="stand" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="var(--ink-2)" strokeWidth="2" /></pattern></defs>
        {drawn}
      </svg>
    </div>
  );
}

export function describePlan(result: EngineResult, slot: number, name: (c: string) => string, slotName: string): string {
  const halls = result.plan.halls.map((h) => {
    const z = result.zones.find((x) => x.id === h.zoneId)!;
    const units = (list: typeof h.fixed, fixed: boolean) => [...new Set(list.map((p) => p.c))].map((c) => {
      const mine = list.filter((p) => p.c === c), p = mine[0]!;
      return `${mine.length > 1 ? `${mine.length} × ` : ""}${name(c)} (${fixed ? "fixed, " : ""}${p.l} by ${p.w} metres${mine.length > 1 ? " each" : ""})`;
    });
    const fixed = units(h.fixed, true);
    const moving = units(h.slots[slot] ?? [], false);
    return `${z.name}: ${[...fixed, ...moving].join(", ") || "free"}`;
  });
  return `Floor fitting, ${slotName}. ${halls.join(". ")}.`;
}
