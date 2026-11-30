/* The confirm step. Extracted values are listed with source and confidence; nothing unconfirmed drives a verdict. */
import { emptyZone, parseLocation, type Provenance, type SiteCard, type Zone } from "@cpm/shared";
import { PROJECT_TYPES } from "./InputRail.tsx";
import { Segmented } from "./common.tsx";

type FieldKey = "L" | "W" | "ceiling" | "area_m2" | "setting" | "surface" | "water" | "stand_sides" | "stands" | "obstacles";
const FIELDS: { key: FieldKey; label: string; unit: string; kind: "number" | "text" | "select"; options?: [string, string][] }[] = [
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

const disputed = (card: SiteCard, zone: Zone, key: string) => card.conflicts.find((c) => !c.resolved && c.field === `${zone.id}.${key}`);

/** Low-confidence and disputed values must be confirmed or edited before analysis. */
export function blockers(card: SiteCard): string[] {
  return card.zones.flatMap((z) => Object.entries(z.field_provenance ?? {})
    .filter(([key, p]) => !p.confirmed && (p.confidence === "low" || disputed(card, z, key)))
    .map(([key]) => `${z.name}: ${FIELDS.find((f) => f.key === key)?.label ?? key}`));
}
export const unconfirmedCount = (card: SiteCard) => card.zones.reduce((n, z) => n + Object.values(z.field_provenance ?? {}).filter((p) => !p.confirmed).length, 0);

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

export function SiteCardEditor({ card, onChange, onAnalyse, onCancel, busy }: { card: SiteCard; onChange(c: SiteCard): void; onAnalyse(): void; onCancel(): void; busy: boolean }) {
  const blocking = blockers(card);
  const open = unconfirmedCount(card);
  const project = (patch: Partial<SiteCard["project"]>) => onChange({ ...card, project: { ...card.project, ...patch } });
  const confirm = (zone: Zone, key: string, value: boolean) =>
    onChange({ ...card, zones: card.zones.map((z) => (z.id === zone.id ? { ...z, field_provenance: { ...z.field_provenance, [key]: { ...z.field_provenance![key]!, confirmed: value } } } : z)) });
  const confirmHigh = () => onChange({
    ...card,
    zones: card.zones.map((z) => ({ ...z, field_provenance: Object.fromEntries(Object.entries(z.field_provenance ?? {}).map(([k, p]) => [k, p.confidence === "high" ? { ...p, confirmed: true } : p])) })),
  });
  const addZone = () => {
    let n = card.zones.length + 1;
    while (card.zones.some((z) => z.id === `Z${n}`)) n++;
    onChange({ ...card, zones: [...card.zones, emptyZone(n)] });
  };

  return (
    <div className="cell-body stack">
      <div className="row">
        <label className="field">Project name<input value={card.project.name ?? ""} onChange={(e) => project({ name: e.target.value || undefined })} /></label>
        <label className="field">Municipality<input value={card.project.municipality ?? ""} onChange={(e) => project({ municipality: e.target.value || undefined })} /></label>
        <label className="field">Project type
          <select value={card.project.type} onChange={(e) => project({ type: e.target.value as SiteCard["project"]["type"] })}>
            {PROJECT_TYPES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </label>
        <label className="field">Coordinates (context only)
          <input defaultValue={card.project.location ? `${card.project.location.lat}, ${card.project.location.lng}` : ""} onBlur={(e) => project({ location: parseLocation(e.target.value) ?? undefined })} />
        </label>
        <div><span className="mono small">PERMANENT INSTALLATIONS ALLOWED?</span>
          <Segmented label="Permanent installations allowed" value={card.project.permanent_installations_allowed} onChange={(v) => project({ permanent_installations_allowed: v })} options={[["yes", "Yes"], ["unknown", "Unknown"], ["no", "No"]]} />
        </div>
      </div>

      {card.zones.map((zone) => (
        <div key={zone.id}>
          <div className="row">
            <label className="field">Space name<input value={zone.name} onChange={(e) => onChange({ ...card, zones: card.zones.map((z) => (z.id === zone.id ? { ...z, name: e.target.value || z.id } : z)) })} /></label>
            <label className="field">Kind
              <select value={zone.kind} onChange={(e) => onChange({ ...card, zones: card.zones.map((z) => (z.id === zone.id ? { ...z, kind: e.target.value as Zone["kind"] } : z)) })}>
                <option value="hall">Hall</option><option value="existing_hall">Existing sports hall</option><option value="room">Room</option><option value="outdoor_area">Outdoor area</option>
              </select>
            </label>
            {card.zones.length > 1 && <button type="button" onClick={() => onChange({ ...card, zones: card.zones.filter((z) => z.id !== zone.id) })}>Remove {zone.name}</button>}
          </div>
          <div className="table-wrap">
            <table className="editor">
              <caption className="sr-only">Site values for {zone.name}</caption>
              <thead><tr><th>Field</th><th>Value</th><th>Unit</th><th>Source</th><th>Confidence</th><th>Confirm</th></tr></thead>
              <tbody>
                {FIELDS.map((f) => {
                  const p = zone.field_provenance?.[f.key];
                  const conflict = disputed(card, zone, f.key);
                  const needs = !!p && !p.confirmed && (p.confidence === "low" || !!conflict);
                  const value = zone[f.key];
                  const label = `${zone.name} ${f.label}`;
                  return (
                    <tr key={f.key} className={needs ? "needs" : ""}>
                      <td>{f.label}</td>
                      <td>
                        {f.kind === "select" ? (
                          <select aria-label={label} value={value == null ? "" : String(value)} onChange={(e) => onChange(setZoneField(card, zone.id, f.key, e.target.value))}>
                            {f.options!.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                          </select>
                        ) : (
                          <input aria-label={label} inputMode={f.kind === "number" ? "decimal" : undefined} key={String(value ?? "")} defaultValue={value == null ? "" : String(value)} placeholder="unknown"
                            onBlur={(e) => { if (e.target.value !== (value == null ? "" : String(value))) onChange(setZoneField(card, zone.id, f.key, e.target.value)); }}
                            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
                        )}
                        {conflict && <div className="row small">Sources disagree:
                          {conflict.candidates.map((c) => <button key={c.value} type="button" className="rid" onClick={() => onChange(setZoneField(card, zone.id, f.key, c.value, { source: `${c.source} (chosen by user)`, confidence: "medium", confirmed: true }))}>use {c.value}, {c.source}</button>)}
                        </div>}
                      </td>
                      <td className="mono">{f.unit}</td>
                      <td className="src">{p ? p.source : "not given"}{p?.evidence_quote && <><br /><q>{p.evidence_quote}</q></>}</td>
                      <td>{p ? <span className="tag">{p.confidence}</span> : ""}</td>
                      <td>{p ? <input type="checkbox" checked={p.confirmed} onChange={(e) => confirm(zone, f.key, e.target.checked)} aria-label={`Confirm ${label}`} /> : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      {card.missing.length > 0 && <div><h4>Not found in the sources</h4><ul>{card.missing.map((m) => <li key={m}>{m}</li>)}</ul></div>}
      {card.conflicts.some((c) => !c.resolved && !/^[^.]+\.(L|W|ceiling|area_m2|setting|water|stand_sides)$/.test(c.field)) && (
        <div><h4>Other disagreements between sources</h4><ul>{card.conflicts.filter((c) => !c.resolved).map((c, i) => <li key={i}>{c.field}: {c.candidates.map((x) => `${x.value} (${x.source})`).join(" or ")}</li>)}</ul></div>
      )}
      {card.notes.length > 0 && <div><h4>Notes</h4><ul>{card.notes.map((m) => <li key={m}>{m}</li>)}</ul></div>}

      {blocking.length > 0 && <p className="error-box" role="status">Confirm or edit these first (low confidence or disagreement): {blocking.join("; ")}.</p>}
      {open > 0 && <p className="small">{open} value(s) are unconfirmed. Unconfirmed values are treated as unknown.</p>}
      <div className="row">
        <button type="button" className="primary" onClick={onAnalyse} disabled={busy || blocking.length > 0}>Analyse</button>
        {open > 0 && <button type="button" onClick={confirmHigh}>Confirm all high-confidence values</button>}
        <button type="button" onClick={addZone} disabled={card.zones.length >= 12}>Add a space</button>
        <button type="button" onClick={onCancel}>Start over</button>
      </div>
    </div>
  );
}
