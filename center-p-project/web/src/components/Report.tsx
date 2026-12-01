/*
 * The client report: a print-only page with what a client needs from the screening, and nothing
 * interactive. "Download report (PDF)" opens the browser's print dialog, where "Save as PDF" makes the file.
 */
import { VERDICT_LABEL, outlineOf, variantOf, zoneArea, type EngineResult, type ExplainResult, type SiteCard } from "@cpm/shared";
import { LOGO_MARK, svgUri } from "../brand/art.ts";
import { Cited, Swatch, useData } from "./common.tsx";
import { FootprintPlan } from "./FootprintPlan.tsx";

const m = (v: number) => (Math.round(v * 10) / 10).toString();

export function Report({ result, site, explanation, disclaimer, limits }: { result: EngineResult; site: SiteCard; explanation: ExplainResult | null; disclaimer: string; limits: string }) {
  const { data } = useData();
  const name = (c: string) => data.sports[c]?.name ?? c;
  const suggestions = explanation?.suggestions ?? [];
  const top = suggestions[0];
  const contacts = [...new Set(suggestions.flatMap((s) => s.sports))].map((c) => ({ code: c, ...data.sports[c]!.federation }));
  const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

  return (
    <article className="report" aria-hidden="true">
      <header className="r-head">
        <div className="brand"><img src={svgUri(LOGO_MARK)} alt="" width={36} height={36} /><span>Center P <em>Match</em></span></div>
        <div className="r-meta">Site screening report · {date}</div>
      </header>
      <h1>{site.project.name ?? "Site screening"}</h1>
      <p className="r-sub">{[site.project.municipality, "Preliminary screening for precision sports"].filter(Boolean).join(" · ")}</p>

      {top && (
        <section className="r-summary">
          <h2>In short</h2>
          <p>The strongest option is <strong>{top.sports.map(name).join(" + ")}</strong>.{top.headline && top.headline !== top.sports.map(name).join(" + ") ? <> <Cited text={top.headline} /></> : null}</p>
          <p className="r-verdicts">{top.sports.map((c) => <span key={c}><Swatch code={c} />{name(c)}: {VERDICT_LABEL[result.perSport[c]!.verdict].toLowerCase()}</span>)}</p>
        </section>
      )}

      <section>
        <h2>The site</h2>
        <table>
          <thead><tr><th>Space</th><th>Size</th><th>Floor area</th><th>Clear height</th><th>Floor</th></tr></thead>
          <tbody>{site.zones.map((z) => {
            const o = outlineOf(z), a = zoneArea(z);
            return <tr key={z.id}><td>{z.name}</td><td>{z.L && z.W ? `${m(z.L)} × ${m(z.W)} m${o && o.length > 4 ? `, ${o.length}-corner shape` : ""}` : "not known"}</td><td>{a ? `${Math.round(a)} m²` : "not known"}</td><td>{z.ceiling != null ? `${z.ceiling} m` : "not known"}</td><td>{z.surface || "not known"}</td></tr>;
          })}</tbody>
        </table>
      </section>

      {result.fitting && (
        <section className="r-plan">
          <h2>Floor plan</h2>
          <p className="r-note">{data.config.slot_names[0]}. Dashed outlines: the floor each sport needs.</p>
          <FootprintPlan result={result} slot={0} width={720} />
        </section>
      )}

      {suggestions.length > 0 && (
        <section>
          <h2>Recommended options</h2>
          {suggestions.map((s, i) => (
            <div key={i} className="r-option">
              <h3>Option {i + 1}: {s.sports.map(name).join(" + ")}</h3>
              <p className="r-verdicts">{s.sports.map((c) => <span key={c}><Swatch code={c} />{name(c)}: {VERDICT_LABEL[result.perSport[c]!.verdict].toLowerCase()}</span>)}</p>
              {s.why_fits.length > 0 && <><h4>Why it might fit</h4><ul>{s.why_fits.slice(0, 5).map((x, j) => <li key={j}><Cited text={x.text} /></li>)}</ul></>}
              {s.conflicts_and_missing.length > 0 && <><h4>Missing or uncertain</h4><ul>{s.conflicts_and_missing.slice(0, 5).map((x, j) => <li key={j}><Cited text={x.text} /></li>)}</ul></>}
              {s.schedule_note && <p><strong>How the week could look.</strong> <Cited text={s.schedule_note} /></p>}
            </div>
          ))}
        </section>
      )}

      <section>
        <h2>All seven sports</h2>
        <table>
          <thead><tr><th>Sport</th><th>Rating</th><th>Format checked</th><th>Best space</th></tr></thead>
          <tbody>{result.sportOrder.map((c) => {
            const s = result.perSport[c]!;
            return <tr key={c}><td><Swatch code={c} />{name(c)}</td><td>{VERDICT_LABEL[s.verdict]}</td><td>{variantOf({ data, options: result.options }, c).name}</td><td>{result.zones.find((z) => z.id === s.bestZoneId)?.name}</td></tr>;
          })}</tbody>
        </table>
      </section>

      <section>
        <h2>Next steps</h2>
        {(explanation?.site_questions.length ?? 0) > 0 && <><h4>Questions for the site owner</h4><ul>{explanation!.site_questions.map((q) => <li key={q.question}><Cited text={q.question} /></li>)}</ul></>}
        {site.missing.length > 0 && <><h4>Still to find out</h4><ul>{site.missing.map((x) => <li key={x}>{x}</li>)}</ul></>}
        {contacts.length > 0 && <><h4>Who to contact at the federations</h4><ul>{contacts.map((c) => <li key={c.code}>{name(c.code)}: {c.contact_person}, {c.name}, {c.email}{c.phone ? `, ${c.phone}` : ""}</li>)}</ul></>}
      </section>

      <footer className="r-foot"><p>{disclaimer}</p><p>{limits}</p></footer>
    </article>
  );
}
