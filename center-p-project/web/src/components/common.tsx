import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import { VERDICT_LABEL, type EngineData, type Verdict } from "@cpm/shared";
import { PICTOGRAMS, svgUri } from "../brand/art.ts";

export const DataContext = createContext<{ data: EngineData; openRecord(id: string): void } | null>(null);
export const useData = () => useContext(DataContext)!;

export function Cell({ n, title, className = "", aside, children, id }: { n?: string; title: string; className?: string; aside?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className={`cell ${className}`} id={id} aria-label={title}>
      <header className="cell-head">
        <h2>{n && <span className="cell-no">{n}</span>}{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}
export const Waiting = ({ children = "waiting for site" }: { children?: ReactNode }) => <p className="waiting">{children}</p>;
export const Stamp = ({ verdict }: { verdict: Verdict }) => <span className={`stamp ${verdict}`}>{VERDICT_LABEL[verdict]}</span>;
/** The sport's pictogram in its data colour; a plain colour square for a sport without one. */
export const Swatch = ({ code }: { code: string }) => {
  const icon = PICTOGRAMS[code];
  const style = { background: `var(--${code}, var(--ink-2))`, ...(icon ? { "--icon": `url("${svgUri(icon)}")` } : { WebkitMask: "none", mask: "none", width: 12, height: 12, verticalAlign: -1 }) } as CSSProperties;
  return <span className="swatch" style={style} aria-hidden="true" />;
};

/** Indeterminate progress: an arrow crosses the range to the target, again and again. */
export const Flight = ({ label }: { label: string }) => (
  <div className="flight" role="img" aria-label={label}>
    <span className="lane" /><span className="arrow" />
    <span className="target"><i style={{ "--icon": `url("${svgUri(PICTOGRAMS.AR!)}")` } as CSSProperties} /></span>
  </div>
);

export function Rid({ id }: { id: string }) {
  const { openRecord, data } = useData();
  if (!data.records.some((r) => r.id === id)) return <span className="tag">{id} (not in data)</span>;
  return <button type="button" className="rid" onClick={() => openRecord(id)} aria-label={`Show record ${id}`}>{id}</button>;
}

const ID = /\[?\b([A-Z]{2}-[A-Za-z0-9-]*-\d{3})\b\]?/g;
/**
 * Text as a reader sees it: record ids such as [CA-area-001] are taken out, with the spaces they leave.
 * The ids still travel with the data and the server still checks them; the full records are in the
 * reasons panel (click a sport in the ledger).
 */
export function Cited({ text }: { text: string; ids?: string[] }) {
  const clean = text.replace(ID, "").replace(/\(\s*[,;]?\s*\)/g, "").replace(/\s+([.,;:)])/g, "$1").replace(/\s{2,}/g, " ").trim();
  return <>{clean}</>;
}

export function Segmented<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [NoInfer<T>, string][]; onChange(v: NoInfer<T>): void }) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {options.map(([key, text]) => <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>{text}</button>)}
    </div>
  );
}
