import { useState } from "react";
import { parseLocation, type PermanentAllowed, type Project } from "@cpm/shared";
import { Segmented } from "./common.tsx";
import { LocationPicker } from "./LocationPicker.tsx";

export interface UploadRequest { files: File[]; text: string; location: { lat: number; lng: number } | null; permanent: PermanentAllowed; projectType: Project["type"] }

export const PROJECT_TYPES: [Project["type"], string][] = [
  ["existing_hall", "Existing hall"], ["conversion", "Conversion"], ["renovation", "Renovation"], ["new_build", "New build"], ["outdoor", "Outdoor site"],
];

export function InputRail({ busy, canRead, planReader, onRead, onManual, onSample, onDemo }: {
  /** planReader: the Python plan reader is running, so a location alone can be read (surroundings from OpenStreetMap). */
  busy: boolean; canRead: boolean; planReader: boolean; onRead(r: UploadRequest): void; onManual(type: Project["type"]): void; onSample(): void; onDemo(): void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState("");
  const [place, setPlace] = useState("");
  const [placeNote, setPlaceNote] = useState("");
  const [type, setType] = useState<Project["type"]>("existing_hall");
  const [permanent, setPermanent] = useState<PermanentAllowed>("unknown");
  const location = place.trim() ? parseLocation(place) : null;
  const hasInput = files.length > 0 || !!text.trim() || (planReader && !!location);

  const locate = () => {
    if (!navigator.geolocation) { setPlaceNote("This browser has no location service."); return; }
    setPlaceNote("Asking the browser…");
    navigator.geolocation.getCurrentPosition(
      (p) => { setPlace(`${p.coords.latitude.toFixed(5)}, ${p.coords.longitude.toFixed(5)}`); setPlaceNote(""); },
      () => setPlaceNote("Location was not shared. Type coordinates instead."),
    );
  };

  return (
    <div className="cell-body stack">
      <button type="button" className="primary" onClick={onSample} disabled={busy}>Load Fyrishov sample</button>
      <label className="field">Project type
        <select value={type} onChange={(e) => setType(e.target.value as Project["type"])}>
          {PROJECT_TYPES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
        </select>
      </label>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); onRead({ files, text, location, permanent, projectType: type }); }}>
        <label className="field">Plans, fact sheets, photos (PDF, PNG, JPEG, WebP; up to 5)
          <input type="file" multiple accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 5))} />
        </label>
        <label className="field">Or describe the site
          <textarea value={text} maxLength={5000} onChange={(e) => setText(e.target.value)} placeholder="A former warehouse, 30 by 18 metres, ceiling about 6 m, concrete floor" />
        </label>
        <div className="field"><span className="small dim">Location (optional)</span>
          <LocationPicker value={location} onChange={(v) => { setPlace(`${v.lat}, ${v.lng}`); setPlaceNote(""); }} />
        </div>
        <label className="field">Coordinates or map link
          <input value={place} onChange={(e) => { setPlace(e.target.value); setPlaceNote(""); }} placeholder="59.8586, 17.6389" />
        </label>
        {place.trim() && !location && <p className="small">Not readable as coordinates or a full Google Maps or OpenStreetMap link.</p>}
        {placeNote && <p className="small" role="status">{placeNote}</p>}
        <div className="row">
          <button type="button" onClick={locate}>Use my location</button>
          {place && <button type="button" onClick={() => { setPlace(""); setPlaceNote(""); }}>Clear location</button>}
        </div>
        <div className="field"><span className="small dim">Permanent installations allowed?</span>
          <Segmented label="Permanent installations allowed" value={permanent} onChange={setPermanent} options={[["yes", "Yes"], ["unknown", "Unknown"], ["no", "No"]]} />
        </div>
        <button type="submit" disabled={busy || !canRead || !hasInput}>{files.length || text.trim() || !location ? "Read files and text" : "Read the location"}</button>
        {!canRead && <p className="small">No API key on the server, so files cannot be read. Add one to .env, type the dimensions, or use demo data.</p>}
      </form>
      <button type="button" onClick={() => onManual(type)} disabled={busy}>Type dimensions by hand</button>
      <button type="button" onClick={onDemo} disabled={busy}>Use demo data</button>
    </div>
  );
}
