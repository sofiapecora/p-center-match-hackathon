/*
 * The site data, shown as a read-only list with an Edit link on every value.
 * There is no separate confirm step: values read from files are used as read, and anything
 * the reader was unsure about is flagged beside the value so the user can fix it in place.
 */
import { useEffect, useState, type ReactNode } from "react";
import { describeOutline, emptyZone, normalizeOutline, outlineOf, parseLocation, parseSizes, zoneArea, type Provenance, type Pt, type SiteCard, type Zone } from "@cpm/shared";
import { PROJECT_TYPES } from "./InputRail.tsx";
import { ShapeEditor } from "./ShapeEditor.tsx";

type FieldKey = "L" | "W" | "ceiling" | "area_m2" | "setting" | "surface" | "water" | "stand_sides" | "stands" | "obstacles";
type Kind = "number" | "text" | "select";
const FIELDS: { key: FieldKey; label: string; unit: string; kind: Kind; options?: [string, string][] }[] = [
  { key: "L", label: "Length", unit: "m", kind: "number" },
  { key: "W", label: "Width", unit: "m", kind: "number" },
  { key: "ceiling", label: "Clear ceiling height", unit: "m", kind: "number" },
  { key: "area_m2", label: "Usable area, if not length × width", unit: "m²", kind: "number" },
  { key: "setting", label: "Setting", unit: "", kind: "select", options: [["unknown", "Unknown"], ["indoor", "Indoor"], ["outdoor", "Outdoor"]] },
  { key: "surface", label: "Floor or surface", unit: "", kind: "text" },
  { key: "water", label: "Water access", unit: "", kind: "select", options: [["", "Unknown"], ["true", "Yes"], ["false", "No"]] },
  { key: "stand_sides", label: "Long sides with stands", unit: "", kind: "select", options: [["0", "0"], ["1", "1"], ["2", "2"]] },
  { key: "stands", label: "Stands", unit: "", kind: "text" },
  { key: "obstacles", label: "Columns and obstacles", unit: "", kind: "text" },
];
const KINDS: [Zone["kind"], string][] = [["hall", "Hall"], ["existing_hall", "Existing sports hall"], ["room", "Room"], ["outdoor_area", "Outdoor area"]];
const PERMANENT: [SiteCard["project"]["permanent_installations_allowed"], string][] = [["yes", "Yes"], ["unknown", "Unknown"], ["no", "No"]];

export function parseField(key: FieldKey, raw: string): unknown {
  if (key === "L" || key === "W" || key === "ceiling" || key === "area_m2") {
    const n = Number(raw.replace(",", "."));
    return raw.trim() && n > 0 ? n : null;
  }
  if (key === "water") return raw === "true" ? true : raw === "false" ? false : null;
  if (key === "stand_sides") return Number(raw) === 2 ? 2 : Number(raw) === 1 ? 1 : 0;
  if (key === "setting") return raw === "indoor" || raw === "outdoor" ? raw : "unknown";
  return raw;
}
const TYPED: Provenance = { source: "typed by user", confidence: "high", confirmed: true };

export function setZoneField(card: SiteCard, zoneId: string, key: FieldKey, raw: string, provenance: Provenance = TYPED): SiteCard {
  return {
    ...card,
    zones: card.zones.map((z) => (z.id === zoneId ? { ...z, [key]: parseField(key, raw), field_provenance: { ...z.field_provenance, [key]: provenance } } : z)),
    conflicts: card.conflicts.map((c) => (c.field === `${zoneId}.${key}` ? { ...c, resolved: true } : c)),
  };
}

/** Every value is used as read: the engine treats unconfirmed values as unknown, so all are accepted here. */
export function acceptAll(card: SiteCard): SiteCard {
  return {
    ...card,
    zones: card.zones.map((z) => ({ ...z, field_provenance: Object.fromEntries(Object.entries(z.field_provenance ?? {}).map(([k, p]) => [k, { ...p, confirmed: true }])) })),
  };
}

const disputed = (card: SiteCard, zone: Zone, key: string) => card.conflicts.find((c) => !c.resolved && c.field === `${zone.id}.${key}`);

function show(f: (typeof FIELDS)[number], value: unknown): string {
  if (value == null || value === "") return "";
  if (f.options) return f.options.find(([k]) => k === String(value))?.[1] ?? String(value);
  return f.unit ? `${value} ${f.unit}` : String(value);
}
const toRaw = (value: unknown) => (value == null ? "" : String(value));

/** One line: label, value, Edit. Edit turns the value into a field; Enter or Save applies it. */
function Row({ label, value, raw, kind, options, aria, title, note, onSave, onEdit, children }: {
  label: string; value: string; raw: string; kind: Kind; options?: [string, string][]; aria: string; title?: string;
  note?: ReactNode; onSave(raw: string): void; onEdit?(): void; children?: ReactNode;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => { if (draft !== null && draft !== raw) onSave(draft); setDraft(null); };
  return (
    <li className="sd-row">
      <span className="sd-label">{label}</span>
      {draft === null ? (
        <>
          <span className={value ? "sd-value" : "sd-value sd-unknown"} title={title}>{value || "unknown"}</span>
          <button type="button" className="sd-edit" aria-label={`Edit ${aria}`} onClick={() => (onEdit ? onEdit() : setDraft(raw))}>Edit</button>
        </>
      ) : (
        <span className="sd-form">
          {kind === "select"
            ? <select aria-label={aria} autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setDraft(null); }}>{options!.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
            : <input aria-label={aria} autoFocus onFocus={(e) => e.currentTarget.select()} value={draft} inputMode={kind === "number" ? "decimal" : undefined} placeholder="unknown"
                onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setDraft(null); }} />}
          <span className="sd-actions">
            <button type="button" className="primary" onClick={save}>Save</button>
            <button type="button" onClick={() => setDraft(null)}>Cancel</button>
          </span>
        </span>
      )}
      {note && <span className="sd-note">{note}</span>}
      {children}
    </li>
  );
}

function Source({ p }: { p?: Provenance }) {
  if (!p) return null;
  return <>{p.source}{p.confidence !== "high" && <span className={`tag ${p.confidence === "low" ? "tag-warn" : ""}`}>{p.confidence} confidence, check</span>}{p.evidence_quote && <q>{p.evidence_quote}</q>}</>;
}

const sourceText = (p?: Provenance) => (p ? `Source: ${p.source}${p.evidence_quote ? ` — "${p.evidence_quote}"` : ""}` : "Not given in the sources");
const flagged = (card: SiteCard, z: Zone, key: string) => z.field_provenance?.[key]?.confidence === "low" || !!disputed(card, z, key);
const MAIN: FieldKey[] = ["L", "W", "ceiling"];
const m = (v: number) => (Math.round(v * 10) / 10).toString();

function summary(z: Zone): string {
  const parts: string[] = [];
  if (z.L && z.W) parts.push(`${m(z.L)} × ${m(z.W)} m`);
  const o = outlineOf(z);
  if (o) parts.push(o.length === 4 ? "rectangle" : `${o.length} corners`);
  const a = zoneArea(z);
  if (a) parts.push(`${Math.round(a)} m²`);
  parts.push(z.ceiling != null ? `ceiling ${z.ceiling} m` : "ceiling unknown");
  return parts.join(" · ");
}

/** All site data, compact: a summary per space, the main values, the rest behind "More details". */
export function SiteData({ card, onChange }: { card: SiteCard; onChange(card: SiteCard, field: string): void }) {
  const [shapeFor, setShapeFor] = useState<string | null>(null);
  // The model panel asks for the shape tool when a site has no size yet.
  useEffect(() => {
    const open = (e: Event) => { const id = (e as CustomEvent<string | undefined>).detail; if (id) setShapeFor(id); };
    window.addEventListener("cpm:draw-shape", open);
    return () => window.removeEventListener("cpm:draw-shape", open);
  }, []);
  const project = (patch: Partial<SiteCard["project"]>, field: string) => onChange({ ...card, project: { ...card.project, ...patch } }, field);
  const zone = (id: string, patch: Partial<Zone>, field: string) => onChange({ ...card, zones: card.zones.map((z) => (z.id === id ? { ...z, ...patch } : z)) }, field);
  const addZone = () => {
    let n = card.zones.length + 1;
    while (card.zones.some((z) => z.id === `Z${n}`)) n++;
    onChange({ ...card, zones: [...card.zones, emptyZone(n)] }, "zones");
  };
  const saveShape = (z: Zone, outline: Pt[] | null) => {
    setShapeFor(null);
    if (!outline) { zone(z.id, { outline: null }, "outline"); return; }
    const n = normalizeOutline(outline);
    const typed = { source: "drawn by user", confidence: "high" as const, confirmed: true };
    zone(z.id, { outline: n.outline, L: n.L, W: n.W, area_m2: null, field_provenance: { ...z.field_provenance, outline: typed, L: typed, W: typed } }, "outline");
  };
  const loc = card.project.location;
  const permanent = PERMANENT.find(([k]) => k === card.project.permanent_installations_allowed)?.[1] ?? "";
  const editing = card.zones.find((z) => z.id === shapeFor);

  const fieldRow = (z: Zone, f: (typeof FIELDS)[number]) => {
    const p = z.field_provenance?.[f.key];
    const conflict = disputed(card, z, f.key);
    const shaped = !!outlineOf(z) && (f.key === "L" || f.key === "W");
    return (
      <Row key={f.key} label={shaped ? `${f.label} (outer)` : f.label} value={show(f, z[f.key])} raw={toRaw(z[f.key])} kind={f.kind} options={f.options} aria={`${z.name} ${f.label}`}
        title={sourceText(p)} note={flagged(card, z, f.key) ? <Source p={p} /> : undefined}
        onEdit={shaped ? () => setShapeFor(z.id) : undefined} onSave={(v) => onChange(setZoneField(card, z.id, f.key, v), f.key)}>
        {conflict && <span className="sd-note">Sources disagree:{" "}
          {conflict.candidates.map((c) => <button key={c.value} type="button" className="rid" onClick={() => onChange(setZoneField(card, z.id, f.key, c.value, { source: `${c.source} (chosen by user)`, confidence: "medium", confirmed: true }), f.key)}>use {c.value}, {c.source}</button>)}
        </span>}
      </Row>
    );
  };

  return (
    <div className="site-data">
      <section>
        <p className="sd-title">{card.project.name ?? "Unnamed site"}</p>
        <p className="sd-sub">{[card.project.municipality, PROJECT_TYPES.find(([k]) => k === card.project.type)?.[1], `permanent installations: ${permanent.toLowerCase()}`].filter(Boolean).join(" · ")}</p>
        <details className="sd-more">
          <summary>Project details</summary>
          <ul className="sd-list">
            <Row label="Name" value={card.project.name ?? ""} raw={card.project.name ?? ""} kind="text" aria="Project name" onSave={(v) => project({ name: v.trim() || undefined }, "name")} />
            <Row label="Municipality" value={card.project.municipality ?? ""} raw={card.project.municipality ?? ""} kind="text" aria="Municipality" onSave={(v) => project({ municipality: v.trim() || undefined }, "municipality")} />
            <Row label="Project type" value={PROJECT_TYPES.find(([k]) => k === card.project.type)?.[1] ?? ""} raw={card.project.type} kind="select" options={PROJECT_TYPES} aria="Project type"
              onSave={(v) => project({ type: v as SiteCard["project"]["type"] }, "type")} />
            <Row label="Location" value={loc ? `${loc.lat}, ${loc.lng}` : ""} raw={loc ? `${loc.lat}, ${loc.lng}` : ""} kind="text" aria="Location" title="Context only: coordinates or a full map link"
              onSave={(v) => project({ location: parseLocation(v) ?? undefined }, "location")} />
            <Row label="Permanent installations" value={permanent} raw={card.project.permanent_installations_allowed} kind="select" options={PERMANENT} aria="Permanent installations allowed"
              onSave={(v) => project({ permanent_installations_allowed: v as SiteCard["project"]["permanent_installations_allowed"] }, "permanent_installations_allowed")} />
          </ul>
        </details>
      </section>

      {card.zones.map((z) => {
        const rest = FIELDS.filter((f) => !MAIN.includes(f.key));
        const promoted = rest.filter((f) => flagged(card, z, f.key));
        const hidden = rest.filter((f) => !promoted.includes(f));
        const o = outlineOf(z);
        return (
          <section key={z.id}>
            <div className="sd-head">
              <h4>{z.name}</h4>
              {card.zones.length > 1 && <button type="button" className="sd-edit" onClick={() => onChange({ ...card, zones: card.zones.filter((x) => x.id !== z.id) }, "zones")}>Remove</button>}
            </div>
            <p className="sd-sub">{summary(z)}</p>
            <ul className="sd-list">
              <Row label="Shape" value={o ? (o.length === 4 ? "Rectangle (drawn)" : describeOutline(o).replace(/^./, (c) => c.toUpperCase())) : "Rectangle"} raw="" kind="text"
                aria={`${z.name} shape`} title={z.field_provenance?.outline ? sourceText(z.field_provenance.outline) : "Draw the floor outline for a space that is not a rectangle"}
                note={z.field_provenance?.outline && z.field_provenance.outline.confidence !== "high" ? <Source p={z.field_provenance.outline} /> : undefined}
                onEdit={() => setShapeFor(z.id)} onSave={() => undefined} />
              {FIELDS.filter((f) => MAIN.includes(f.key)).map((f) => fieldRow(z, f))}
              {promoted.map((f) => fieldRow(z, f))}
              {(z.kind === "outdoor_area" || z.setting === "outdoor") && (
                <Row label="Planned buildings" value={z.buildings?.length ? z.buildings.map(([a, b]) => `${m(a)} × ${m(b)} m`).join(", ") : "none"}
                  raw={(z.buildings ?? []).map(([a, b]) => `${a} x ${b}`).join(", ")} kind="text" aria={`${z.name} planned buildings`}
                  title="Buildings to put on this area, length × width in metres, separated by commas. They are drawn on the plan and kept clear of the sports."
                  onSave={(v) => zone(z.id, { buildings: parseSizes(v) }, "buildings")} />
              )}
            </ul>
            <details className="sd-more">
              <summary>More details ({hidden.length + 2})</summary>
              <ul className="sd-list">
                <Row label="Space name" value={z.name} raw={z.name} kind="text" aria={`${z.name} space name`} onSave={(v) => zone(z.id, { name: v.trim() || z.id }, "name")} />
                <Row label="Kind" value={KINDS.find(([k]) => k === z.kind)?.[1] ?? ""} raw={z.kind} kind="select" options={KINDS} aria={`${z.name} kind`} onSave={(v) => zone(z.id, { kind: v as Zone["kind"] }, "kind")} />
                {hidden.map((f) => fieldRow(z, f))}
              </ul>
            </details>
          </section>
        );
      })}
      <div className="row">
        {card.zones.length < 12 && <button type="button" className="sd-edit" onClick={addZone}>+ Add a space</button>}
      </div>

      {card.shared_support.length > 0 && (
        <details className="sd-more">
          <summary>Facility and surroundings ({card.shared_support.length})</summary>
          <ul className="small">{card.shared_support.map((m) => <li key={m}>{m}</li>)}</ul>
        </details>
      )}
      {(card.missing.length > 0 || card.notes.length > 0) && (
        <details className="sd-more">
          <summary>Not found and notes ({card.missing.length + card.notes.length})</summary>
          <ul className="small">{[...card.missing, ...card.notes].map((m) => <li key={m}>{m}</li>)}</ul>
        </details>
      )}

      {editing && (
        <>
          <div className="scrim" onClick={() => setShapeFor(null)} />
          <aside className="drawer drawer-wide" role="dialog" aria-modal="true" aria-labelledby="shape-title">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <h3 id="shape-title">Shape of {editing.name}</h3>
              <button type="button" onClick={() => setShapeFor(null)}>Close</button>
            </div>
            <ShapeEditor zone={editing} onSave={(o) => saveShape(editing, o)} onClose={() => setShapeFor(null)} />
          </aside>
        </>
      )}
    </div>
  );
}
