import { useState } from "react";
import { parseLocation, type PermanentAllowed, type Project } from "@cpm/shared";
import { Segmented } from "./common.tsx";
import { LocationPicker } from "./LocationPicker.tsx";

export interface UploadRequest { files: File[]; text: string; urls: string[]; location: { lat: number; lng: number } | null; permanent: PermanentAllowed; projectType: Project["type"] }

/** http(s) links, one per line (spaces or commas also work). */
const parseLinks = (raw: string) => [...new Set(raw.split(/[\s,]+/).filter((u) => /^https?:\/\/\S+$/i.test(u)))];

const ACCEPT = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
const EXAMPLES: [string, string][] = [
  ["Old warehouse", "A former warehouse, 40 by 20 metres, clear ceiling about 7 m, concrete floor, no columns. Next to a school and a bus stop."],
  ["School sports hall", "A school sports hall, 42 by 21 metres, ceiling 9 m, sprung sports floor, fixed stands along one long side. Free in the evenings."],
  ["L-shaped hall", "An L-shaped hall: 40 by 20 metres with a 15 by 10 metre corner cut out, ceiling 6 m, concrete floor."],
];

export const PROJECT_TYPES: [Project["type"], string][] = [
  ["existing_hall", "Existing hall"], ["conversion", "Conversion"], ["renovation", "Renovation"], ["new_build", "New build"], ["outdoor", "Outdoor site"],
];

export function InputRail({ busy, canRead, planReader, onRead, onManual, onSample, onDemo }: {
  /** planReader: the Python plan reader is running, so a location alone can be read (surroundings from OpenStreetMap). */
  busy: boolean; canRead: boolean; planReader: boolean; onRead(r: UploadRequest): void; onManual(type: Project["type"]): void; onSample(): void; onDemo(): void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState("");
  const [links, setLinks] = useState("");
  const [place, setPlace] = useState("");
  const [placeNote, setPlaceNote] = useState("");
  const [type, setType] = useState<Project["type"]>("existing_hall");
  const [permanent, setPermanent] = useState<PermanentAllowed>("unknown");
  const [over, setOver] = useState(false);
  const [hint, setHint] = useState("");
  const addFiles = (list: FileList | File[]) => {
    const ok = [...list].filter((f) => ACCEPT.includes(f.type));
    setFiles((prev) => [...prev, ...ok].slice(0, 5));
    setHint(ok.length < [...list].length ? "Only PDF, PNG, JPEG and WebP files can be read." : "");
  };
  const location = place.trim() ? parseLocation(place) : null;
  const urls = parseLinks(links);
  const badLinks = links.trim() !== "" && urls.length === 0;
  const hasInput = files.length > 0 || !!text.trim() || urls.length > 0 || (planReader && !!location);

  const locate = () => {
    if (!navigator.geolocation) { setPlaceNote("This browser has no location service."); return; }
    setPlaceNote("Asking the browser…");
    navigator.geolocation.getCurrentPosition(
      (p) => { setPlace(`${p.coords.latitude.toFixed(5)}, ${p.coords.longitude.toFixed(5)}`); setPlaceNote(""); },
      () => setPlaceNote("Location was not shared. Type coordinates instead."),
    );
  };

  const submit = () => {
    if (!hasInput) { setHint(planReader ? "Describe the site, add a file or a website link, or pick a location first, or try an example below." : "Describe the site, add a file or a website link first, or try an example below."); return; }
    if (!canRead) { setHint("Reading text, files and links needs an API key on the server: set ANTHROPIC_API_KEY, or ANTHROPIC_AUTH_TOKEN with ANTHROPIC_BASE_URL, in center-p-project/.env and restart it. Or enter the size by hand."); return; }
    setHint("");
    onRead({ files, text, urls: urls.slice(0, 3), location, permanent, projectType: type });
  };
  return (
    <div className="cell-body stack">
      <p className="small dim">Describe a hall or site, upload its plans or fact sheet, or pick it on the map. It is checked against the seven precision sports in Center P.</p>
      <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label className="field">Describe the site
          <textarea value={text} maxLength={5000} onChange={(e) => { setText(e.target.value); setHint(""); }} placeholder="A former warehouse, 30 by 18 metres, ceiling about 6 m, concrete floor" />
        </label>
        <div className="chips" role="group" aria-label="Fill in an example description">
          <span className="small dim">Try:</span>
          {EXAMPLES.map(([label, example]) => <button key={label} type="button" className="chip" onClick={() => { setText(example); setHint(""); }}>{label}</button>)}
        </div>
        {/* A drop area that matches the design; the native file input stays inside it for keyboards and screen readers. */}
        <label className={`dropzone${over ? " over" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}>
          <input type="file" multiple accept={ACCEPT.join(",")} className="sr-only" onChange={(e) => { addFiles(e.target.files ?? []); e.target.value = ""; }} />
          <strong>Drop plans or fact sheets here</strong>
          <span>or <u>browse</u> · PDF, PNG, JPEG or WebP, up to 5 files</span>
        </label>
        <label className="field">Website links (venue or municipal pages, fact sheet links)
          <textarea rows={2} value={links} onChange={(e) => { setLinks(e.target.value); setHint(""); }} placeholder="https://fyrishov.se/idrott/hallar/hall-b/" />
        </label>
        {badLinks && <p className="small">Start each link with http:// or https://.</p>}
        {urls.length > 3 && <p className="small">Only the first 3 links are read.</p>}
        {files.length > 0 && (
          <ul className="file-list">{files.map((f, i) => (
            <li key={`${f.name}-${i}`}><span>{f.name}</span><button type="button" className="sd-edit" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>Remove</button></li>
          ))}</ul>
        )}
        <div className="field"><span className="small dim">Location (optional)</span>
          <LocationPicker value={location} onChange={(v) => { setPlace(`${v.lat}, ${v.lng}`); setPlaceNote(""); }} />
        </div>
        <label className="field">Or coordinates / a Google maps link
          <input value={place} onChange={(e) => { setPlace(e.target.value); setPlaceNote(""); }} placeholder="59.8586, 17.6389" />
        </label>
        {place.trim() && !location && <p className="small">Not readable as coordinates or a full map link.</p>}
        {placeNote && <p className="small" role="status">{placeNote}</p>}
        <div className="row">
          <button type="button" className="sd-edit" onClick={locate}>Use my location</button>
          {place && <button type="button" className="sd-edit" onClick={() => { setPlace(""); setPlaceNote(""); }}>Clear location</button>}
        </div>
        <details className="sd-more">
          <summary>More options</summary>
          <div className="stack" style={{ marginTop: 8 }}>
            <label className="field">Project type
              <select value={type} onChange={(e) => setType(e.target.value as Project["type"])}>
                {PROJECT_TYPES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
              </select>
            </label>
            <div className="field"><span className="small dim">Permanent installations allowed?</span>
              <Segmented label="Permanent installations allowed" value={permanent} onChange={setPermanent} options={[["yes", "Yes"], ["unknown", "Unknown"], ["no", "No"]]} />
            </div>
          </div>
        </details>
        <button type="submit" className="primary" disabled={busy}>{files.length || text.trim() || !location ? "Analyse site" : "Read the location"}</button>
        {hint && <p className="small hint" role="status">{hint}</p>}
      </form>
      <div className="start-links">
        <button type="button" className="sd-edit" onClick={onSample} disabled={busy}>See an example</button>
        <button type="button" className="sd-edit" onClick={() => onManual(type)} disabled={busy}>Enter the size by hand</button>
      </div>
    </div>
  );
}
