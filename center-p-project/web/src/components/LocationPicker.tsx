/*
 * OpenStreetMap location picker: click the map, drag the pin, or search an address.
 * Tiles come from tile.openstreetmap.org and search from Nominatim, both on explicit user
 * action only (no autocomplete), as their usage policies ask. Nothing is sent to our server
 * until the user reads the files.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export interface LatLng { lat: number; lng: number }
interface Hit { lat: string; lon: string; display_name: string }

const SWEDEN: [number, number] = [62.5, 16.5];
const round = (n: number) => Math.round(n * 1e5) / 1e5;
const pin = L.divIcon({ className: "map-pin", iconSize: [18, 18], iconAnchor: [9, 9] });

export function LocationPicker({ value, onChange }: { value: LatLng | null; onChange(v: LatLng): void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (!box.current) return;
    const m = L.map(box.current, { center: value ? [value.lat, value.lng] : SWEDEN, zoom: value ? 15 : 4, scrollWheelZoom: false, attributionControl: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    }).addTo(m);
    m.attributionControl.setPrefix(false);
    m.on("click", (e: L.LeafletMouseEvent) => change.current({ lat: round(e.latlng.lat), lng: round(e.latlng.lng) }));
    map.current = m;
    // The rail can change width after mount (fonts, scrollbars): let Leaflet re-measure.
    const resize = new ResizeObserver(() => m.invalidateSize());
    resize.observe(box.current);
    return () => { resize.disconnect(); m.remove(); map.current = null; marker.current = null; };
  }, []);

  // Keep the pin in step with the value (typed coordinates, browser location, clicks, search).
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!value) { marker.current?.remove(); marker.current = null; return; }
    const at: [number, number] = [value.lat, value.lng];
    if (!marker.current) {
      marker.current = L.marker(at, { icon: pin, draggable: true, keyboard: false, title: "Site location" }).addTo(m);
      marker.current.on("dragend", () => { const p = marker.current!.getLatLng(); change.current({ lat: round(p.lat), lng: round(p.lng) }); });
    } else marker.current.setLatLng(at);
    if (!m.getBounds().pad(-0.1).contains(at)) m.setView(at, Math.max(m.getZoom(), 15));
  }, [value?.lat, value?.lng]);

  const search = async () => {
    const q = query.trim();
    if (!q) return;
    setStatus("Searching OpenStreetMap…"); setHits([]);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`;
      const all: Hit[] = await fetch(url, { headers: { "Accept-Language": "sv,en" }, signal: AbortSignal.timeout(10_000) }).then((r) => (r.ok ? r.json() : Promise.reject()));
      // One venue is often several OSM objects (building, sports centre, pool) with the same name.
      const found = all.filter((h, i) => all.findIndex((o) => o.display_name === h.display_name) === i);
      if (!found.length) { setStatus("No place found. Try a street, a town or a venue name."); return; }
      if (found.length === 1) pick(found[0]!);
      else { setHits(found); setStatus(""); }
    } catch {
      setStatus("The search did not answer. Click the map instead.");
    }
  };
  const pick = (hit: Hit) => {
    const v = { lat: round(Number(hit.lat)), lng: round(Number(hit.lon)) };
    setHits([]); setStatus(hit.display_name);
    onChange(v);
    map.current?.setView([v.lat, v.lng], 16);
  };
  const enter = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === "Enter") { e.preventDefault(); void search(); } };

  return (
    <div className="map-picker">
      <div className="map-search">
        <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={enter} placeholder="Search an address or venue" aria-label="Search a place on the map" />
        <button type="button" onClick={search} disabled={!query.trim()}>Find</button>
      </div>
      {hits.length > 0 && (
        <ul className="map-hits" aria-label="Search results">
          {hits.map((h) => <li key={`${h.lat},${h.lon}`}><button type="button" onClick={() => pick(h)}>{h.display_name}</button></li>)}
        </ul>
      )}
      {status && <p className="small" role="status">{status}</p>}
      <div ref={box} className="map-box" role="application" aria-label="Map: click to place the site, drag the pin to adjust" />
      <p className="small dim">Click the map to place the site. The reader looks up transport, parking and neighbours around it.</p>
    </div>
  );
}
