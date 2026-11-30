/*
 * The site data, shown as a read-only list with an Edit link on every value.
 * There is no separate confirm step: values read from files are used as read, and anything
 * the reader was unsure about is flagged beside the value so the user can fix it in place.
 */
import { useState } from "react";
import { emptyZone, parseLocation, type Provenance, type SiteCard, type Zone } from "@cpm/shared";
import { PROJECT_TYPES } from "./InputRail.tsx";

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

/** One label/value row; Edit turns the value into a field, Enter or Save applies it. */
function Row({ label, value, raw, kind, options, aria, note, onSave, children }: {
  label: string; value: string; raw: string; kind: Kind; options?: [string, string][]; aria: string; note?: React.ReactNode; onSave(raw: string): void; children?: React.ReactNode;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => { if (draft !== null && draft !== raw) onSave(draft); setDraft(null); };
  return (
    <li className="sd-row">
      <span className="sd-label">{label}</span>
      {draft === null ? (
        <>
          <span className={value ? "sd-value" : "sd-value sd-unknown"}>{value || "unknown"}</span>
          <button type="button" className="sd-edit" aria-label={`Edit ${aria}`} onClick={() => setDraft(raw)}>Edit</button>
        </>
      ) : (
        <span className="sd-form">
          {kind === "select"
            ? <select aria-label={aria} autoFocus value={draft} onChange={(e) => setDraft(e.target.value)}>{options!.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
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

/** All site data, grouped by project and by space. `onChange` gets the new card and the field that changed. */
export function SiteData({ card, onChange }: { card: SiteCard; onChange(card: SiteCard, field: string): void }) {
  const project = (patch: Partial<SiteCard["project"]>, field: string) => onChange({ ...card, project: { ...card.project, ...patch } }, field);
  const zone = (id: string, patch: Partial<Zone>, field: string) => onChange({ ...card, zones: card.zones.map((z) => (z.id === id ? { ...z, ...patch } : z)) }, field);
  const addZone = () => {
    let n = card.zones.length + 1;
    while (card.zones.some((z) => z.id === `Z${n}`)) n++;
    onChange({ ...card, zones: [...card.zones, emptyZone(n)] }, "zones");
  };
  const loc = card.project.location;

  return (
    <div className="site-data">
      <section>
        <h4>Project</h4>
        <ul className="sd-list">
          <Row label="Name" value={card.project.name ?? ""} raw={card.project.name ?? ""} kind="text" aria="Project name" onSave={(v) => project({ name: v.trim() || undefined }, "name")} />
          <Row label="Municipality" value={card.project.municipality ?? ""} raw={card.project.municipality ?? ""} kind="text" aria="Municipality" onSave={(v) => project({ municipality: v.trim() || undefined }, "municipality")} />
          <Row label="Project type" value={PROJECT_TYPES.find(([k]) => k === card.project.type)?.[1] ?? ""} raw={card.project.type} kind="select" options={PROJECT_TYPES} aria="Project type"
            onSave={(v) => project({ type: v as SiteCard["project"]["type"] }, "type")} />
          <Row label="Location" value={loc ? `${loc.lat}, ${loc.lng}` : ""} raw={loc ? `${loc.lat}, ${loc.lng}` : ""} kind="text" aria="Location"
            note="Context only: coordinates or a full map link." onSave={(v) => project({ location: parseLocation(v) ?? undefined }, "location")} />
          <Row label="Permanent installations allowed" value={PERMANENT.find(([k]) => k === card.project.permanent_installations_allowed)?.[1] ?? ""} raw={card.project.permanent_installations_allowed}
            kind="select" options={PERMANENT} aria="Permanent installations allowed" onSave={(v) => project({ permanent_installations_allowed: v as SiteCard["project"]["permanent_installations_allowed"] }, "permanent_installations_allowed")} />
        </ul>
      </section>

      {card.zones.map((z) => (
        <section key={z.id}>
          <div className="sd-head">
            <h4>{z.name}</h4>
            {card.zones.length > 1 && <button type="button" className="sd-edit" onClick={() => onChange({ ...card, zones: card.zones.filter((x) => x.id !== z.id) }, "zones")}>Remove</button>}
          </div>
          <ul className="sd-list">
            <Row label="Space name" value={z.name} raw={z.name} kind="text" aria={`${z.name} space name`} onSave={(v) => zone(z.id, { name: v.trim() || z.id }, "name")} />
            <Row label="Kind" value={KINDS.find(([k]) => k === z.kind)?.[1] ?? ""} raw={z.kind} kind="select" options={KINDS} aria={`${z.name} kind`} onSave={(v) => zone(z.id, { kind: v as Zone["kind"] }, "kind")} />
            {FIELDS.map((f) => {
              const p = z.field_provenance?.[f.key];
              const conflict = disputed(card, z, f.key);
              return (
                <Row key={f.key} label={f.label} value={show(f, z[f.key])} raw={toRaw(z[f.key])} kind={f.kind} options={f.options} aria={`${z.name} ${f.label}`}
                  note={<Source p={p} />} onSave={(v) => onChange(setZoneField(card, z.id, f.key, v), f.key)}>
                  {conflict && <span className="sd-note">Sources disagree:{" "}
                    {conflict.candidates.map((c) => <button key={c.value} type="button" className="rid" onClick={() => onChange(setZoneField(card, z.id, f.key, c.value, { source: `${c.source} (chosen by user)`, confidence: "medium", confirmed: true }), f.key)}>use {c.value}, {c.source}</button>)}
                  </span>}
                </Row>
              );
            })}
          </ul>
        </section>
      ))}
      {card.zones.length < 12 && <button type="button" onClick={addZone}>Add a space</button>}

      {card.missing.length > 0 && <section><h4>Not found in the sources</h4><ul>{card.missing.map((m) => <li key={m}>{m}</li>)}</ul></section>}
      {card.notes.length > 0 && <section><h4>Notes</h4><ul>{card.notes.map((m) => <li key={m}>{m}</li>)}</ul></section>}
    </div>
  );
}
