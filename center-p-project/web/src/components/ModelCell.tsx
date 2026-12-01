import { useEffect, useMemo, useRef, useState } from "react";
import { MAX_UNITS, variantOf, zoneArea, type EngineOptions, type EngineResult, type SiteCard, type Zone } from "@cpm/shared";
import { Hall3D, type Hall3DHandle } from "../three/Hall3D.tsx";
import { buildScene } from "../three/scene.ts";
import { FootprintPlan, describePlan } from "./FootprintPlan.tsx";
import { Cell, Segmented, Swatch, useData } from "./common.tsx";

const HINT = "Drag to rotate · scroll or pinch to zoom · shift-drag to pan · click equipment for details";
const SLIDERS = [
  { field: "ceiling" as const, label: "ceiling height", min: 2, max: 12, step: 0.1 },
  { field: "W" as const, label: "width", min: 8, max: 30, step: 0.5 },
  { field: "L" as const, label: "length", min: 10, max: 60, step: 0.5 },
];

interface Props {
  result: EngineResult; site: SiteCard; options: EngineOptions; slot: number; view: "3d" | "plan"; dirty: boolean;
  onSlot(s: number): void; onView(v: "3d" | "plan"): void; onOptions(o: Partial<EngineOptions>): void;
  onSlide(zoneId: string, field: "ceiling" | "W" | "L", value: number): void; onReset(): void; onFocusSport(c: string): void;
}

export function ModelCell({ result, site, options, slot, view, dirty, onSlot, onView, onOptions, onSlide, onReset, onFocusSport }: Props) {
  const { data } = useData();
  const stage = useRef<Hall3DHandle>(null);
  const [auto, setAuto] = useState(false);
  const [caption, setCaption] = useState(HINT);
  const [touring, setTouring] = useState(false);
  const [no3d, setNo3d] = useState(false);
  const timers = useRef<number[]>([]);
  const [param, setParam] = useState("");
  const name = (c: string) => data.sports[c]?.name ?? c;
  const slotNames = data.config.slot_names.slice(0, options.slotCount);
  const scene = useMemo(() => buildScene(data, result, slot), [data, result, slot]);
  const show3d = view === "3d" && !no3d && result.fitting;

  const stopTour = () => { timers.current.forEach(clearTimeout); timers.current = []; setTouring(false); setCaption(HINT); };
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  // The latest result is read inside tour steps, which run after later renders.
  const latest = useRef(result);
  latest.current = result;
  const slotText = (s: number) => {
    const names = latest.current.plan.halls.flatMap((h) => (h.slots[s] ?? []).map((p) => name(p.c)));
    return `${slotNames[s]}: ${names.join(", ") || "free"}`;
  };
  const playTour = () => {
    if (touring) { stopTour(); return; }
    if (view !== "3d") onView("3d");
    const last = result.plan.halls.length - 1;
    const fixed = [...new Set(result.plan.halls.flatMap((h) => h.fixed.map((p) => name(p.c))))];
    const fixedHall = Math.max(0, result.plan.halls.findIndex((h) => h.fixed.length));
    const steps: [number, string | null, number, (() => string) | string][] = [
      [0, "overview", 0, "Halls at true size. Dashed outlines show the floor each sport needs."],
      [4200, `inside:${last}`, 0, () => slotText(0)],
      ...slotNames.slice(1).map((_, i): [number, null, number, () => string] => [i ? 4000 : 4600, null, i + 1, () => slotText(i + 1)]),
      ...(fixed.length ? [[4000, `inside:${fixedHall}`, 0, `${fixed.join(" and ")} stay all week${options.permanentAllowed === "yes" ? "." : ", if the owner allows a permanent installation."}`] as [number, string, number, string]] : []),
      [5200, "top", 0, "Top view: how the pieces share the floor."],
      [3600, "overview", 0, "Change a site value below and the model rebuilds."],
    ];
    setTouring(true);
    let at = 0;
    for (const [wait, camera, s, text] of steps) {
      at += wait;
      timers.current.push(window.setTimeout(() => {
        onSlot(s);
        if (camera) stage.current?.go(camera);
        // Wait one frame so the caption describes the slot that is now shown.
        timers.current.push(window.setTimeout(() => setCaption(typeof text === "function" ? text() : text), 60));
      }, at));
    }
    timers.current.push(window.setTimeout(stopTour, at + 3800));
  };

  const params = site.zones.flatMap((z: Zone) => SLIDERS.filter((s) => typeof z[s.field] === "number").map((s) => ({ ...s, id: `${z.id}.${s.field}`, zone: z })));
  const active = params.find((p) => p.id === param) ?? params[0];
  const activeValue = active ? (active.zone[active.field] as number) : 0;
  const min = active ? Math.min(active.min, Math.floor(activeValue)) : 0;
  const max = active ? Math.max(active.max, Math.ceil(activeValue)) : 1;
  const tickStep = max - min > 30 ? 5 : 1;

  const formats = result.sportOrder.filter((c) => data.variants[c]!.length > 1);
  // How many units per sport: every ticked sport can be set to a number, or "as many as fit" (Auto).
  const placedUnits = result.plan.units ?? {};
  const unitSports = result.sportOrder.filter((c) => options.enabledSports.includes(c) || placedUnits[c] || options.counts?.[c]);
  // The first edit freezes every sport at what it has now, so nothing else grows or moves on its own;
  // from then on only the numbers given here count ("Auto" = as many as fit, for that sport only).
  const setCount = (c: string, n: number) => {
    const frozen = options.fillRest === "one" ? {} : Object.fromEntries(unitSports.flatMap((x) => (placedUnits[x] ? [[x, placedUnits[x]!.placed]] : [])));
    setAtMost(({ [c]: _, ...rest }) => rest);
    onOptions({ fillRest: "one", counts: { ...frozen, ...options.counts, [c]: Math.max(0, Math.min(maxTotal, n)) } });
  };
  // Asked for more than any hall can take: set the number back to what fits and say so, so the
  // number shown is always what is on the plan.
  const [atMost, setAtMost] = useState<Record<string, number>>({});
  useEffect(() => {
    const over = unitSports.filter((c) => (options.counts?.[c] ?? 0) > (placedUnits[c]?.placed ?? Infinity));
    if (!over.length) return;
    setAtMost((m) => ({ ...m, ...Object.fromEntries(over.map((c) => [c, placedUnits[c]!.placed])) }));
    onOptions({ counts: { ...options.counts, ...Object.fromEntries(over.map((c) => [c, placedUnits[c]!.placed])) } });
  }, [result]); // eslint-disable-line react-hooks/exhaustive-deps
  const zoneName = (id: string) => result.zones.find((z) => z.id === id)?.name ?? id;
  // at most 12 per building: the total can be 12 for each hall or area on the plan
  const maxTotal = MAX_UNITS * Math.max(1, result.plan.halls.length);
  const unitStatus = (c: string) => {
    const u = placedUnits[c], want = options.counts?.[c] ?? (options.fillRest === "one" ? 1 : 0);
    if (!u) return want ? `none of ${want} fit` : "not on the plan";
    const halls = Object.entries(u.byZone ?? {});
    const where = halls.length > 1 ? `: ${halls.map(([id, n]) => `${n} in ${zoneName(id)}`).join(", ")}` : "";
    if (want && u.placed < want) return `${u.placed} of ${want} asked for fit${where}`;
    return `${u.placed} ${want ? "placed" : "fit"}${where}`;
  };
  const label = result.fitting ? describePlan(result, slot, name, slotNames[slot] ?? "") : "";

  return (
    <Cell title="Floor plan" className="c-model slab" aside={result.fitting ? <Segmented label="View" value={view} onChange={(v) => { stopTour(); onView(v); }} options={[["3d", "3D"], ["plan", "2D plan"]]} /> : undefined}>
      {!result.fitting ? (
        <div className="cell-body">
          {result.zones.every((z) => z.setting === "outdoor" || z.kind === "outdoor_area") ? (
            <p><strong>No floor fitting for this site.</strong> None of its spaces has a known length and width. Add them under Your site to see the plan. The verdicts, reasons and suggestions below still apply.</p>
          ) : (
            <>
              <p><strong>No floor to fit sports on yet.</strong> The size of the space is not known. Draw its shape (any shape, not only rectangles) or type its length and width under Your site, and the plan appears here.</p>
              <button type="button" className="primary" onClick={() => window.dispatchEvent(new CustomEvent("cpm:draw-shape", { detail: result.zones.find((z) => z.setting !== "outdoor" && z.kind !== "outdoor_area")?.id }))}>Draw the shape</button>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="slab-section">
            <Segmented label="Time slot" value={slot} onChange={(s) => { stopTour(); onSlot(s); }} options={slotNames.map((n, i) => [i, n])} />
            {show3d && (
              <div className="row camera-row">
                {/* One view menu instead of a row of camera buttons. */}
                <label className="field">View
                  <select value="" onChange={(e) => { stopTour(); if (e.target.value) stage.current?.go(e.target.value); e.target.value = ""; }}>
                    <option value="">Choose a view…</option>
                    <option value="overview">Overview</option>
                    <option value="top">From above</option>
                    {scene.zones.map((z, i) => <option key={z.id} value={`inside:${i}`}>Inside {z.name}</option>)}
                    {scene.zones.map((z, i) => z.standSides > 0 && <option key={`s${z.id}`} value={`stands:${i}`}>From the stands, {z.name}</option>)}
                  </select>
                </label>
                <div className="tabs" role="group" aria-label="Camera">
                  <button type="button" aria-pressed={auto} onClick={() => stage.current?.setAuto(!auto)}>Rotate</button>
                  <button type="button" aria-pressed={touring} onClick={playTour}>{touring ? "Stop tour" : "Play tour"}</button>
                </div>
              </div>
            )}
          </div>
          <div className="stage">
            {show3d
              ? <Hall3D ref={stage} scene={scene} label={label} onAutoChange={setAuto} onUserInput={stopTour} onFocusSport={onFocusSport} onUnavailable={() => setNo3d(true)} />
              : <FootprintPlan result={result} slot={slot} />}
            <i className="crop tl" /><i className="crop tr" /><i className="crop bl" /><i className="crop br" />
          </div>
          {show3d && <p className="caption" aria-live="polite">{caption}</p>}
          <p className="sr-only">{label}</p>
        </>
      )}
      <details className="slab-section try" open={dirty}>
        <summary>What if… (ceiling, size, permanent installations, formats)</summary>
        {active && (
          <>
            <label className="field">Try a different value
              <select value={active.id} onChange={(e) => setParam(e.target.value)}>
                {params.map((p) => <option key={p.id} value={p.id}>{p.zone.name} {p.label}</option>)}
              </select>
            </label>
            <div className="slider">
              <div>
                <input type="range" min={min} max={max} step={active.step} value={activeValue} data-testid="slider" aria-label={`${active.zone.name} ${active.label} in metres`}
                  onChange={(e) => { stopTour(); onSlide(active.zone.id, active.field, Number(e.target.value)); }} />
                <div className="ticks" aria-hidden="true">{Array.from({ length: Math.floor((max - min) / tickStep) + 1 }, (_, i) => <i key={i} className={(min + i * tickStep) % (tickStep * 5) === 0 ? "major" : ""} />)}</div>
              </div>
              <output className="value-box">{activeValue.toFixed(1)} m</output>
            </div>
          </>
        )}
        <div className="row">
          <span className="small">Permanent installations</span>
          <Segmented label="Permanent installations allowed (what-if)" value={options.permanentAllowed} onChange={(v) => onOptions({ permanentAllowed: v })} options={[["yes", "Yes"], ["unknown", "Unknown"], ["no", "No"]]} />
          {formats.map((c) => (
            <label key={c} className="field">{name(c)} format
              <select value={options.format[c] ?? data.variants[c]![0]!.key} onChange={(e) => onOptions({ format: { ...options.format, [c]: e.target.value } })}>
                {data.variants[c]!.map((v) => <option key={v.key} value={v.key}>{v.name}</option>)}
              </select>
            </label>
          ))}
        </div>
      </details>
      {dirty && <div className="slab-section"><div className="row"><span className="tag">what-if values shown</span><div className="tabs"><button type="button" onClick={onReset}>Reset to confirmed values</button></div></div></div>}
      {result.fitting && (
        <div className="slab-section small">
          {result.plan.halls.map((h) => {
            const z = result.zones.find((x) => x.id === h.zoneId)!;
            const used = [...h.fixed, ...(h.slots[slot] ?? [])].reduce((s, p) => s + p.l * p.w, 0), total = zoneArea(z) ?? z.L! * z.W!;
            return <div key={z.id}><span className="mono">{z.name}: {Math.round(used)} of {Math.round(total)} m² used</span><div className="meter"><i style={{ width: `${Math.min(100, (100 * used) / total)}%` }} /></div></div>;
          })}
          {result.plan.unplaced.length > 0 && <p>Not placed: {result.plan.unplaced.map(([c, why]) => `${name(c)} (${why})`).join("; ")}.</p>}
        </div>
      )}
      {result.fitting && unitSports.length > 0 && (
        <div className="slab-section units" aria-label="How many of each sport">
          <p className="units-title">How many</p>
          {unitSports.map((c) => {
            const v = variantOf({ data, options }, c);
            const want = options.counts?.[c] ?? (options.fillRest === "one" ? 1 : 0), placed = placedUnits[c]?.placed ?? 0, shown = want || placed;
            const short = want > 0 && placed < want;
            return (
              <div key={c} className="units-row">
                <div>
                  <span className="units-name"><Swatch code={c} />{name(c)}</span>
                  <span className="small units-unit">{v.name} · {v.rect_m[0]} × {v.rect_m[1]} m each</span>
                </div>
                <div className="tabs" role="group" aria-label={`How many ${name(c)}`}>
                  <button type="button" aria-label={`Fewer ${name(c)}`} disabled={shown <= 1} onClick={() => setCount(c, shown - 1)}>−</button>
                  <input className="units-count" type="number" inputMode="numeric" min={1} max={maxTotal} value={shown}
                    aria-label={`Number of ${name(c)} (${v.name})`}
                    onChange={(e) => { const n = Math.round(Number(e.target.value)); if (n >= 1) setCount(c, n); }}
                    onFocus={(e) => e.target.select()} />
                  <button type="button" aria-label={`More ${name(c)}`} disabled={shown >= maxTotal || atMost[c] === shown}
                    title={shown >= maxTotal ? `At most ${MAX_UNITS} per building` : atMost[c] === shown ? "No more fit with the current halls" : undefined}
                    onClick={() => setCount(c, shown + 1)}>+</button>
                  <button type="button" aria-pressed={!want} onClick={() => setCount(c, 0)}>Auto</button>
                </div>
                <span className={`small units-status${short ? " short" : ""}`}>{want ? "" : "Auto: "}{unitStatus(c)}</span>
                {atMost[c] === shown && <span className="small units-status short" role="status">That is the most that fits with the current halls and settings ({shown}). Free floor elsewhere, a larger hall or fewer of another sport would make room.</span>}
                {shown >= maxTotal && atMost[c] !== shown && <span className="small units-status" role="status">{MAX_UNITS} per building is the most ({maxTotal} on this site).</span>}
              </div>
            );
          })}
        </div>
      )}
      {result.fitting && (
        <details className="slab-section">
          <summary>How to read the plan, and weekly use</summary>
          <p className="small">Dashed floor outline: the space a sport needs. See-through equipment: a fixed installation that depends on the owner's permission. Record sizes are used for billiard tables, lamp height, shooter width, minigolf lanes and boule pistes. Arrows, casting arcs, minigolf obstacles, people, the 18 m archery distance and ball sizes are illustrative. A red line or arc is above the ceiling.</p>
          <div className="table-wrap" style={{ color: "var(--ink)", background: "var(--paper-3)" }}>
            <table>
              <thead><tr><th>Hall</th>{slotNames.map((n) => <th key={n}>{n}</th>)}</tr></thead>
              <tbody>{result.plan.halls.map((h) => (
                <tr key={h.zoneId}><th scope="row">{result.zones.find((z) => z.id === h.zoneId)!.name}</th>
                  {slotNames.map((_, s) => {
                    const list = [...h.fixed, ...(h.slots[s] ?? [])];
                    const codes = [...new Set(list.map((p) => p.c))];
                    return <td key={s}>{codes.length ? codes.map((c) => { const n = list.filter((p) => p.c === c).length; return <div key={c}><Swatch code={c} />{n > 1 ? `${n} × ` : ""}{name(c)}</div>; }) : "free"}</td>;
                  })}
                </tr>
              ))}</tbody>
            </table>
          </div>
        </details>
      )}
    </Cell>
  );
}
