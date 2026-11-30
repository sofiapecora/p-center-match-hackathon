import { useState } from "react";
import { parseLocation, type PermanentAllowed, type Project } from "@cpm/shared";
import { Segmented } from "./common.tsx";

export interface UploadRequest { files: File[]; text: string; location: { lat: number; lng: number } | null; permanent: PermanentAllowed; projectType: Project["type"] }

export const PROJECT_TYPES: [Project["type"], string][] = [
  ["existing_hall", "Existing hall"], ["conversion", "Conversion"], ["renovation", "Renovation"], ["new_build", "New build"], ["outdoor", "Outdoor site"],
];

export function InputRail({ busy, canRead, onRead, onManual, onSample, onDemo }: {
  busy: boolean; canRead: boolean; onRead(r: UploadRequest): void; onManual(type: Project["type"]): void; onSample(): void; onDemo(): void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState("");
  const [place, setPlace] = useState("");
  const [placeNote, setPlaceNote] = useState("");
  const [type, setType] = useState<Project["type"]>("existing_hall");
  const [permanent, setPermanent] = useState<PermanentAllowed>("unknown");
  const location = place.trim() ? parseLocation(place) : null;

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
        <label className="field">Location (coordinates or map link, optional)
          <input value={place} onChange={(e) => { setPlace(e.target.value); setPlaceNote(""); }} placeholder="59.8586, 17.6389" />
        </label>
        {place.trim() && !location && <p className="small">Not readable as coordinates or a full map link.</p>}
        {placeNote && <p className="small" role="status">{placeNote}</p>}
        <button type="button" onClick={locate}>Use my location</button>
        <div className="field"><span className="mono small">PERMANENT INSTALLATIONS ALLOWED?</span>
          <Segmented label="Permanent installations allowed" value={permanent} onChange={setPermanent} options={[["yes", "Yes"], ["unknown", "Unknown"], ["no", "No"]]} />
        </div>
        <button type="submit" disabled={busy || !canRead || (!files.length && !text.trim())}>Read files and text</button>
        {!canRead && <p className="small">No API key on the server, so files cannot be read. Add one to .env, type the dimensions, or use demo data.</p>}
      </form>
      <button type="button" onClick={() => onManual(type)} disabled={busy}>Type dimensions by hand</button>
      <button type="button" onClick={onDemo} disabled={busy}>Use demo data</button>
    </div>
  );
}
