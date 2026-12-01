/* Cells 03 to 06: ledger, suggestions, questions and follow-up, reasons. */
import { useState, type ReactNode } from "react";
import { VERDICT_LABEL, assess, makeContext, pairOf, variantOf, type EngineResult, type ExplainResult, type SitePatch, type SiteCard, type Suggestion } from "@cpm/shared";
import type { ExplainDone } from "../api.ts";
import { Cell, Cited, Flight, Rid, Stamp, Swatch, useData } from "./common.tsx";

export function Ledger({ result, focus, onFocus, onToggle }: { result: EngineResult; focus: string; onFocus(c: string): void; onToggle(c: string, on: boolean): void }) {
  const { data } = useData();
  const downgraded = (code: string) => result.judgements?.some((j) => j.recordId.startsWith(`${code}-`) && (j.status === "fail" || j.status === "unknown"));
  return (
    <Cell title="Sports at a glance" className="c-ledger" aside={<span>Tick to show on the plan</span>}>
      <ul className="ledger" data-testid="ledger">
        {result.sportOrder.map((code) => {
          const s = result.perSport[code]!;
          const zone = result.zones.find((z) => z.id === s.bestZoneId)!;
          return (
            <li key={code} className={focus === code ? "focus" : ""} data-sport={code} data-verdict={s.verdict}>
              <input type="checkbox" checked={result.options.enabledSports.includes(code)} onChange={(e) => onToggle(code, e.target.checked)} aria-label={`Show ${data.sports[code]!.name} on the model`} />
              <button type="button" className="link" onClick={() => onFocus(code)}><Swatch code={code} />{data.sports[code]!.name}</button>
              <Stamp verdict={s.verdict} />
              <span className="sub">{variantOf({ data, options: result.options }, code).name} · fits best in {zone.name}{downgraded(code) ? " · a written requirement is still open" : ""}</span>
            </li>
          );
        })}
      </ul>
    </Cell>
  );
}

export interface ExplainState { running: boolean; progress: string[]; draft: string; done: ExplainDone | null; stale: boolean }

export function Suggestions({ result, explain, selected, onSelect, onShow, onRewrite }: {
  result: EngineResult; explain: ExplainState; selected: number; onSelect(i: number): void; onShow(sports: string[]): void; onRewrite(): void;
}) {
  const { data } = useData();
  const done = explain.done;
  const list = done?.result.suggestions ?? [];
  const s = list[Math.min(selected, list.length - 1)];
  const candidate = s && result.candidates.find((c) => [...c.sports].sort().join() === [...s.sports].sort().join());
  return (
    <Cell title="Recommendations" className="c-sugg" aside={done && <span className="sr-only" data-testid="source-tag">
      {done.source === "llm" ? "AI text, checked against records" : done.source === "demo" ? `Demo data: ${done.demoKind}` : "Built from records, no AI text"}
    </span>}>
      <div className="cell-body suggestion">
        {explain.running && (
          <div aria-live="polite">
            <Flight label="Writing the suggestions" />
            {/* Server progress ("Draft failed 2 check(s)…") and the unchecked draft stay out of view. */}
            <p className="small dim">Writing suggestions…</p>
          </div>
        )}
        {explain.stale && !explain.running && (
          <div className="error-box"><p>The site details changed. The ratings and the plan are up to date; the text below is not yet.</p><button type="button" onClick={onRewrite}>Update the text</button></div>
        )}
        {done && !list.length && <p>None of the sports or combinations fits with the details given so far.</p>}
        {!!list.length && (
          <div className="tabs" role="group" aria-label="Recommendation">
            {list.map((x, i) => <button key={i} type="button" aria-pressed={x === s} onClick={() => onSelect(i)} aria-label={`Option ${i + 1}: ${x.sports.map((c) => data.sports[c]?.name ?? c).join(", ")}`}>Option {i + 1} {x.sports.map((c) => <Swatch key={c} code={c} />)}</button>)}
          </div>
        )}
        {s && (
          <article data-testid="suggestion">
            <h3>{s.sports.map((c) => data.sports[c]?.name ?? c).join(" + ")}</h3>
            {s.headline !== s.sports.map((c) => data.sports[c]?.name ?? c).join(" + ") && <p><Cited text={s.headline} /></p>}
            <div className="row">
              {s.sports.map((c) => result.perSport[c] && <span key={c} className="verdict-pair"><Swatch code={c} /><span className="small">{data.sports[c]?.name ?? c}</span> <Stamp verdict={result.perSport[c]!.verdict} /></span>)}
              <button type="button" onClick={() => onShow(s.sports)}>Show on model</button>
            </div>
            <p className="small dim">Based on preliminary federation figures; confirm with the federations before deciding.{candidate?.conditionalPairs ? ` ${candidate.conditionalPairs === 1 ? "One sharing arrangement" : `${candidate.conditionalPairs} sharing arrangements`} still to confirm.` : ""}</p>
            <SuggestionLists key={s.sports.join("+")} s={s} />
            {s.schedule_note && <p className="small"><strong>Schedule.</strong> <Cited text={s.schedule_note} /></p>}
          </article>
        )}
      </div>
    </Cell>
  );
}

const SHORT = 3;
const FULL = 5;
type ListKey = "why" | "missing" | "verify";

/** The three lists of a suggestion as tabs, each showing its first few points until "Show all". */
function SuggestionLists({ s }: { s: Suggestion }) {
  const [tab, setTab] = useState<ListKey>("why");
  const [all, setAll] = useState(false);
  const lists: Record<ListKey, { label: string; items: ReactNode[] }> = {
    why: { label: "Why it might fit", items: s.why_fits.map((x, i) => <li key={i}><Cited text={x.text} ids={x.record_ids} /></li>) },
    missing: { label: "Missing and conflicts", items: s.conflicts_and_missing.map((x, i) => <li key={i}><Cited text={x.text} ids={x.record_ids} /></li>) },
    verify: { label: "What to verify, who to ask", items: s.verify.map((x, i) => <li key={i}><Cited text={x.text} ids={x.record_ids} /> <span className="small dim">Ask: {x.ask}</span></li>) },
  };
  const shown = lists[tab].items;
  // Short lists show in full; only longer ones start with the first few points.
  const long = shown.length > FULL;
  return (
    <div className="sugg-lists">
      <div className="tabs" role="group" aria-label="Details of this suggestion">
        {(Object.keys(lists) as ListKey[]).map((k) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => { setTab(k); setAll(false); }}>{lists[k].label} ({lists[k].items.length})</button>)}
      </div>
      {shown.length ? <ul className="cited">{all || !long ? shown : shown.slice(0, SHORT)}</ul> : <p className="small dim">Nothing here.</p>}
      {long && <button type="button" className="sd-edit" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${shown.length}`}</button>}
    </div>
  );
}

export interface ChatState { turns: { role: "user" | "assistant"; content: string; checked?: boolean }[]; patches: SitePatch[]; busy: boolean; error: string }

export function Questions({ explanation, site, chat, canAsk, askNote, onAsk, onPatch, onDismiss }: {
  explanation: ExplainResult | null; site: SiteCard; chat: ChatState; canAsk: boolean; askNote: string;
  onAsk(q: string): void; onPatch(p: SitePatch): void; onDismiss(p: SitePatch): void;
}) {
  const [question, setQuestion] = useState("");
  const zoneName = (id: string | null) => site.zones.find((z) => z.id === id)?.name ?? "Project";
  return (
    <Cell title="Next steps" className="c-ask">
      <div className="cell-body">
        <h4>Questions that could change the result</h4>
        <ul>{(explanation?.site_questions ?? []).map((q) => <li key={q.question}><Cited text={q.question} /> <span className="small dim"><Cited text={q.why_it_matters} />{q.could_change.length ? ` Affects: ${q.could_change.join(", ")}.` : ""}</span></li>)}</ul>
        {site.missing.length > 0 && <><h4>Not found in your documents</h4><ul>{site.missing.map((m) => <li key={m}>{m}</li>)}</ul></>}
        <h4>Ask a question</h4>
        <div className="chat" aria-live="polite">
          {chat.turns.map((t, i) => <div key={i} className={t.role}><span className="mono small">{t.role === "user" ? "You" : "Answer"}: </span><Cited text={t.content} /></div>)}
          {chat.patches.map((p) => (
            <div key={`${p.zoneId}.${p.field}`} className="patch">
              <p>Suggested update: <strong>{zoneName(p.zoneId)}, {FIELD_LABEL[p.field] ?? p.field}: {p.value}</strong></p>
              <div className="row"><button type="button" className="primary" onClick={() => onPatch(p)}>Apply</button><button type="button" onClick={() => onDismiss(p)}>Discard</button></div>
            </div>
          ))}
        </div>
        {chat.error && <p className="error-box" role="alert">{chat.error}</p>}
        <form onSubmit={(e) => { e.preventDefault(); if (question.trim()) { onAsk(question.trim()); setQuestion(""); } }} className="stack">
          <label className="field">Ask about this site, or tell us something new about it
            <textarea value={question} maxLength={2000} onChange={(e) => setQuestion(e.target.value)} placeholder="What if the columns are 6 m apart?" disabled={!canAsk} />
          </label>
          <div><button type="submit" disabled={!canAsk || chat.busy || !question.trim()}>{chat.busy ? "Checking…" : "Ask"}</button></div>
          {!canAsk && <p className="small">{askNote}</p>}
        </form>
      </div>
    </Cell>
  );
}

const FIELD_LABEL: Record<string, string> = {
  L: "length (m)", W: "width (m)", ceiling: "clear ceiling height (m)", area_m2: "usable area (m²)", setting: "indoor or outdoor", surface: "floor",
  water: "water access", stand_sides: "sides with stands", stands: "stands", obstacles: "columns and obstacles", permanent_installations_allowed: "permanent installations allowed",
};

const RELATION = { side_by_side: "Same room, same time", time_share: "Same floor, different times", separate_rooms: "Separate rooms, shared support" };

export function Reasons({ result, focus }: { result: EngineResult; focus: string }) {
  const { data } = useData();
  const code = result.perSport[focus] ? focus : result.sportOrder[0]!;
  const sport = result.perSport[code]!;
  const variant = variantOf({ data, options: result.options }, code);
  const contact = data.sports[code]!.federation;
  const ctx = makeContext(data, result.zones, result.options);
  const judged = (result.judgements ?? []).filter((j) => j.recordId.startsWith(`${code}-`) && j.status !== "not_applicable");
  const record = (id: string) => data.records.find((r) => r.id === id)!;
  return (
    <Cell title={`Details: ${data.sports[code]!.name}`} className="c-reasons" id="reasons">
      <div className="cell-body">
        <p><Swatch code={code} /><strong>{variant.name}.</strong> {variant.how} {variant.basis.map((id) => <Rid key={id} id={id} />)}{variant.derived && <span className="tag">footprint is a team estimate</span>}</p>
        {result.zones.map((z) => {
          const a = sport.perZone[z.id] ?? assess(ctx, code, z);
          return (
            <div key={z.id}>
              <h3>{z.name} <Stamp verdict={a.verdict} /></h3>
              <div className="table-wrap">
                <table>
                  <caption className="sr-only">Requirement checks for {z.name}: {VERDICT_LABEL[a.verdict]}</caption>
                  <thead><tr><th>Record</th><th>Requirement</th><th>Site</th><th>Needs</th><th>Result</th><th>Evidence</th></tr></thead>
                  <tbody>{a.checks.map((t) => (
                    <tr key={t.recordId}>
                      <td><Rid id={t.recordId} /></td><td>{record(t.recordId).label}</td><td className="num">{t.site}</td>
                      <td className="num">{t.need}{t.strength === "soft" ? " (preferred)" : ""}</td>
                      <td className={t.result === "pass" ? "" : "hatched"}><strong>{t.result === "pass" ? "passes" : t.result === "unknown" ? "unknown" : t.strength === "hard" ? "fails" : "below recommended"}</strong></td>
                      <td className="num">{record(t.recordId).evidence}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              {a.notes.length > 0 && <ul>{a.notes.map((n) => <li key={n}><Cited text={n} /></li>)}</ul>}
            </div>
          );
        })}
        {judged.length > 0 && <>
          <h3>Text requirements, judged by AI</h3>
          <p className="small">These can only lower a verdict. A code check is never overridden.</p>
          <div className="table-wrap"><table><thead><tr><th>Record</th><th>Result</th><th>Reason</th><th>Site field</th></tr></thead>
            <tbody>{judged.map((j) => <tr key={j.recordId}><td><Rid id={j.recordId} /></td><td><strong>{j.status}</strong></td><td>{j.reason}</td><td className="num">{j.siteField}</td></tr>)}</tbody></table></div>
        </>}
        <h3>What needs to be verified</h3>
        <ul>{variant.verify.map((v) => <li key={v.text}>{v.text} {v.ids.map((id) => <Rid key={id} id={id} />)}</li>)}</ul>
        <h3>Who to ask</h3>
        <p>{contact.name}: {contact.contact_person}, <a href={`mailto:${contact.email}`}>{contact.email}</a>{contact.phone ? `, ${contact.phone}` : ""}. For facts about the building, ask the venue or property owner.</p>
        <h3>Sharing with the other sports</h3>
        <p className="small">Team estimates from the federation pages, not federation-approved.</p>
        <div className="table-wrap"><table><thead><tr><th>With</th><th>How</th><th>Why</th></tr></thead>
          <tbody>{result.sportOrder.filter((o) => o !== code).map((o) => { const p = pairOf(data, code, o); return (
            <tr key={o}><td><Swatch code={o} />{data.sports[o]!.name}</td><td>{RELATION[p.relation]}{p.conditional ? " (to verify)" : ""}</td><td>{p.note} {p.ids.map((id) => <Rid key={id} id={id} />)}</td></tr>
          ); })}</tbody></table></div>
      </div>
    </Cell>
  );
}
