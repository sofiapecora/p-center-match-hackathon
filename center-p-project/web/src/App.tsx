import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { analyze, buildFallback, defaultOptions, maxFit, withWishedBuildings, wishedCounts, emptyZone, type EngineData, type EngineOptions, type EngineResult, type JudgementCheck, type Project, type SiteCard, type SitePatch, type StageTiming, type Zone } from "@cpm/shared";
import { api, type Health } from "./api.ts";
import { InputRail, type UploadRequest } from "./components/InputRail.tsx";
import { SiteData, acceptAll, setZoneField, parseField } from "./components/SiteCardEditor.tsx";
import { ModelCell } from "./components/ModelCell.tsx";
import { Ledger, Questions, Reasons, Suggestions, type ChatState, type ExplainState } from "./components/Results.tsx";
import { Cell, DataContext, Flight, Swatch } from "./components/common.tsx";
import { Banner } from "./brand/Banner.tsx";
import { Report } from "./components/Report.tsx";
import { Cover } from "./components/Cover.tsx";

type Phase = "empty" | "extracting" | "editing" | "results";
interface Failure { stage: string; message: string; retry(): void }
const NO_EXPLANATION: ExplainState = { running: false, progress: [], draft: "", done: null, stale: false };
const NO_CHAT: ChatState = { turns: [], patches: [], busy: false, error: "" };
const LIMITS = "All requirement values are preliminary unless a federation has verified them. The sharing table and some footprints are team estimates. Shooting ceiling, lighting and ventilation numbers and the indoor Ultimate ceiling are missing from the data. Floor fitting covers spaces with a known length and width or a drawn outline, on a 0.5 m grid; outdoor areas are laid out as open ground, and columns, doors, slopes and surroundings are not modelled. Floor-plan reading depends on printed dimensions: check every value read from a file, especially those flagged as low confidence, and edit it under Your site.";
const FRIENDLY_STAGE: Record<string, string> = { extract: "reading your files", explain: "writing the recommendations", "load sample": "loading the example" };
const FOOTER = "Screening support based on preliminary federation requirements. Confirm with the federation contacts before any decision.";

/* The model first shows the largest set of sports that fits the site at once (maxFit in the engine). */

export function App() {
  const [data, setData] = useState<EngineData | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [bootError, setBootError] = useState("");
  const [phase, setPhase] = useState<Phase>("empty");
  // The cover shows first; it goes once the user starts, and "New site" returns to the form, not the cover.
  const [cover, setCover] = useState(true);
  const [demo, setDemo] = useState(false);
  const [draft, setDraft] = useState<SiteCard | null>(null);
  const [confirmed, setConfirmed] = useState<SiteCard | null>(null);
  const [site, setSite] = useState<SiteCard | null>(null);
  const [options, setOptions] = useState<EngineOptions | null>(null);
  const [judgements, setJudgements] = useState<JudgementCheck[] | undefined>();
  const [judgeNote, setJudgeNote] = useState("");
  const [progress, setProgress] = useState<{ message: string; at: number }[]>([]);
  const [explain, setExplain] = useState<ExplainState>(NO_EXPLANATION);
  const [chat, setChat] = useState<ChatState>(NO_CHAT);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [runLog, setRunLog] = useState<(StageTiming | { stage: string; model: string; ms: number })[]>([]);
  const [slot, setSlot] = useState(0);
  const [view, setView] = useState<"3d" | "plan">("3d");
  const [focus, setFocus] = useState("");
  const [selected, setSelected] = useState(0);
  const [record, setRecord] = useState<string | null>(null);
  const [reasonsOpen, setReasonsOpen] = useState(false);
  const run = useRef(0);

  const boot = useCallback(() => {
    setBootError("");
    Promise.all([api.data(), api.health()]).then(([d, h]) => { setData(d); setHealth(h); if (h.demo) setDemo(true); }).catch((e: Error) => setBootError(e.message));
  }, []);
  useEffect(boot, [boot]);

  const result = useMemo(() => (data && site && options ? analyze(site, data, options, judgements) : null), [data, site, options, judgements]);
  const canRead = !!health?.hasKey || demo;

  const reset = () => { run.current++; setPhase("empty"); setDraft(null); setSite(null); setConfirmed(null); setOptions(null); setJudgements(undefined); setExplain(NO_EXPLANATION); setChat(NO_CHAT); setFailure(null); setProgress([]); setDemo(!!health?.demo); setSlot(0); setSelected(0); setJudgeNote(""); };
  // There is no confirm step: a loaded, read or typed site goes straight to the results.
  const loadSample = async () => {
    try { const useDemo = !!health?.demo; setDemo(useDemo); analyse(acceptAll(await api.sample()), undefined, useDemo); }
    catch (e) { setFailure({ stage: "load sample", message: (e as Error).message, retry: loadSample }); }
  };

  const read = async (request: UploadRequest | null, useDemo: boolean) => {
    const id = ++run.current, started = Date.now();
    setPhase("extracting"); setProgress([]); setFailure(null); setDemo(useDemo);
    const form = new FormData();
    if (useDemo) form.set("demo", "1");
    if (request && !useDemo) {
      for (const f of request.files) form.append("files", f);
      form.set("text", request.text); form.set("permanent", request.permanent); form.set("projectType", request.projectType);
      if (request.urls.length) form.set("urls", request.urls.join("\n"));
      if (request.location) { form.set("lat", String(request.location.lat)); form.set("lng", String(request.location.lng)); }
    }
    try {
      const out = await api.extract(form, (message) => id === run.current && setProgress((p) => [...p, { message, at: Date.now() - started }]));
      if (id !== run.current) return;
      setRunLog((log) => [...log, ...out.timings, { stage: "extract total", model: out.source, ms: out.totalMs }]);
      setDraft(out.siteCard);
      analyse(acceptAll(out.siteCard), undefined, useDemo);
    } catch (e) {
      if (id !== run.current) return;
      setPhase("empty");
      setFailure({ stage: "extract", message: (e as Error).message, retry: () => read(request, useDemo) });
    }
  };

  const writeSuggestions = useCallback(async (card: SiteCard, opts: EngineOptions, checks: JudgementCheck[] | undefined, useDemo: boolean) => {
    if (!data) return;
    const id = run.current;
    const local = (reason: string) => setExplain({ ...NO_EXPLANATION, done: { result: buildFallback(data, analyze(card, data, opts, checks)), source: "fallback", reason, timings: [], totalMs: 0 } });
    setSelected(0); setChat(NO_CHAT);
    if (!useDemo && !health?.hasKey) { local("No API key on the server, so this text was assembled from the records by code."); return; }
    setExplain({ ...NO_EXPLANATION, running: true });
    try {
      const out = await api.explain({ siteCard: card, options: opts, judgements: checks, demo: useDemo }, {
        progress: (m) => id === run.current && setExplain((s) => ({ ...s, progress: [...s.progress, m], draft: "" })),
        delta: (t) => id === run.current && setExplain((s) => ({ ...s, draft: s.draft + t })),
      });
      if (id !== run.current) return;
      setRunLog((log) => [...log, ...out.timings, { stage: "explain total", model: out.source, ms: out.totalMs }]);
      setExplain({ ...NO_EXPLANATION, done: out });
    } catch (e) {
      if (id !== run.current) return;
      local(`${(e as Error).message} Showing text assembled from the records instead.`);
      setFailure({ stage: "explain", message: (e as Error).message, retry: () => { setFailure(null); writeSuggestions(card, opts, checks, useDemo); } });
    }
  }, [data, health]);

  const analyse = async (cardIn: SiteCard, keep?: Partial<EngineOptions>, useDemo = demo) => {
    if (!data) return;
    const id = ++run.current;
    // "We will put a 40 x 20 m building here" in the description: the buildings go onto the largest outdoor
    // area, once (after that the list under Your site is what counts, even when emptied).
    const card = withWishedBuildings(cardIn);
    // "I want two archery fields" in the description sets how many units to fit (the "How many" panel still wins).
    const wished = wishedCounts(card.project.free_text, data);
    const base: EngineOptions = {
      ...defaultOptions(data, card.project.permanent_installations_allowed), ...keep, counts: { ...wished, ...keep?.counts },
      // numbers given in the text: only those count; other sports get one unit instead of filling the hall
      ...(Object.keys(wished).length ? { fillRest: "one" as const } : {}),
    };
    const withWished = (codes: string[]) => [...new Set([...codes, ...Object.keys(wished)])];
    const opts = { ...base, enabledSports: withWished(maxFit(card, data, base)) };
    const copy = structuredClone(card);
    setConfirmed(copy); setSite(copy); setOptions(opts); setJudgements(undefined); setJudgeNote(""); setPhase("results"); setSlot(0); setFailure(null);
    setExplain({ ...NO_EXPLANATION, running: true, progress: ["Checking text requirements."] });
    const first = analyze(copy, data, opts);
    // Open the plan where the sport the user asked for is ("I want two archery fields").
    const asked = Object.keys(wished).find((c) => first.plan.units?.[c]);
    const askedSlot = asked ? Math.max(0, ...first.plan.halls.map((h) => h.slots.findIndex((sl) => sl.some((p) => p.c === asked)))) : 0;
    if (asked) setSlot(askedSlot);
    setFocus(asked ?? first.candidates[0]?.sports[0] ?? data.config.sport_order[0]!);
    let checks: JudgementCheck[] | undefined;
    if (!useDemo && health?.hasKey) {
      try {
        const out = await api.analyze({ siteCard: copy, options: opts, judge: true });
        if (id !== run.current) return;
        checks = out.engine.judgements;
        setRunLog((log) => [...log, ...out.timings]);
        if (checks) {
          setJudgements(checks);
          setOptions({ ...opts, enabledSports: withWished(maxFit(copy, data, opts, checks)) });
        }
        if (out.judgement === "failed") setJudgeNote(`Text requirements were not checked: ${out.message}`);
      } catch (e) { setJudgeNote(`Text requirements were not checked: ${(e as Error).message}`); }
    } else setJudgeNote("Text requirements are not judged without a live model. Only the numeric gates are applied; read the verify lists.");
    if (id === run.current) await writeSuggestions(copy, opts, checks, useDemo);
  };

  const changed = () => setExplain((s) => (s.done ? { ...s, stale: true } : s));
  const dirty = !!site && !!confirmed && JSON.stringify(site.zones) !== JSON.stringify(confirmed.zones);

  const slide = (zoneId: string, field: "ceiling" | "W" | "L", value: number) => {
    // A drawn outline stretches with the length or width slider, so the what-if keeps its shape.
    const stretch = (z: Zone): Zone => {
      if (!z.outline || (field !== "L" && field !== "W")) return { ...z, [field]: value };
      const f = value / ((field === "L" ? z.L : z.W) || value);
      return { ...z, [field]: value, outline: z.outline.map(([x, y]) => (field === "L" ? [x * f, y] : [x, y * f]) as [number, number]) };
    };
    setSite((s) => s && { ...s, zones: s.zones.map((z) => (z.id === zoneId ? stretch(z) : z)) });
    changed();
  };
  const changeOptions = (patch: Partial<EngineOptions>) => {
    if (!data || !site || !options) return;
    const next = { ...options, ...patch };
    // A different permission or format changes what can be suggested, so the shown sports follow it.
    if (patch.permanentAllowed || patch.format) { next.enabledSports = maxFit(site, data, next, judgements); changed(); }
    setOptions(next);
  };
  /** Put one recommendation's sports on the model, starting from the first time slot. */
  const showOnModel = (sports: string[]) => { changeOptions({ enabledSports: sports }); setSlot(0); setFocus(sports[0]!); };

  const focusSport = (code: string) => {
    // The full requirement checks for a sport open in a side panel instead of a table at the bottom of the page.
    setFocus(code);
    setReasonsOpen(true);
  };

  const ask = async (question: string) => {
    if (!site || !options) return;
    const turns = [...chat.turns, { role: "user" as const, content: question }];
    setChat((c) => ({ ...c, turns, busy: true, error: "" }));
    const id = run.current;
    try {
      const history = turns.slice(-19);
      while (history[0]?.role !== "user") history.shift();
      const out = await api.ask({ siteCard: site, options, judgements, demo, messages: history.map(({ role, content }) => ({ role, content })) });
      if (id !== run.current) return;
      setRunLog((log) => [...log, ...out.timings]);
      setChat((c) => ({ ...c, busy: false, turns: [...turns, { role: "assistant", content: out.text, checked: out.checked }], patches: out.patches }));
    } catch (e) {
      if (id === run.current) setChat((c) => ({ ...c, busy: false, turns: chat.turns, error: (e as Error).message }));
    }
  };
  const applyPatch = (patch: SitePatch) => {
    if (!site || !options) return;
    let card: SiteCard;
    if (patch.field === "permanent_installations_allowed") {
      const value = patch.value === "yes" || patch.value === "no" ? patch.value : "unknown";
      card = { ...site, project: { ...site.project, permanent_installations_allowed: value } };
      analyse(card, { format: options.format });
      return;
    }
    const field = patch.field as Parameters<typeof parseField>[0];
    card = setZoneField(site, patch.zoneId!, field, patch.value, { source: patch.source, confidence: "high", confirmed: true });
    analyse(card, { format: options.format, permanentAllowed: options.permanentAllowed });
  };

  useEffect(() => {
    if (!reasonsOpen || record) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setReasonsOpen(false);
    const before = document.activeElement as HTMLElement | null;
    document.getElementById("reasons-close")?.focus();
    window.addEventListener("keydown", close);
    return () => { window.removeEventListener("keydown", close); before?.focus(); };
  }, [reasonsOpen, record]);

  useEffect(() => {
    if (!record) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setRecord(null);
    const before = document.activeElement as HTMLElement | null;
    document.getElementById("drawer-close")?.focus();
    window.addEventListener("keydown", close);
    return () => { window.removeEventListener("keydown", close); before?.focus(); };
  }, [record]);

  if (!data) return (
    <main className="sheet"><div className="cell cell-body">
      {bootError ? <div className="error-box" role="alert"><p>Could not load the data. {bootError}</p><button type="button" onClick={boot}>Retry</button></div> : <p className="mono">Loading requirement data…</p>}
    </div></main>
  );

  const shownRecord = record ? data.records.find((r) => r.id === record) : undefined;
  const project: Project | undefined = (site ?? draft)?.project;
  return (
    <DataContext.Provider value={{ data, openRecord: setRecord }}>
      <a className="skip" href="#content">Skip to content</a>
      <Banner />
      <div className="sheet">
        {cover && phase === "empty" ? (
          <Cover onStart={() => { setCover(false); window.scrollTo(0, 0); }} onExample={() => { setCover(false); window.scrollTo(0, 0); loadSample(); }} />
        ) : (<>
        <header className="title-block">
          <div className="head">
            <h1>Site screening</h1>
            {phase === "results" && result && (
              <button type="button" className="primary report-btn" disabled={explain.running} onClick={() => {
                // The PDF gets a useful file name from the page title.
                const before = document.title;
                document.title = `Center P screening – ${confirmed?.project.name ?? "site"}`;
                window.addEventListener("afterprint", () => { document.title = before; }, { once: true });
                window.print();
              }}>Download report (PDF)</button>
            )}
          </div>
          {phase !== "results" && <p className="promise">Find out which precision sports could fit your hall, and how.</p>}
          {phase === "results" && (
            // One quiet line under the title; a site without a name is called by its spaces.
            <p className="meta-line">
              <span>{project?.name || (site ?? draft)?.zones.map((z) => z.name).join(", ") || "Unnamed site"}{project?.municipality && !project.name?.includes(project.municipality) ? `, ${project.municipality}` : ""}</span>
              <span>{new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</span>
              {demo ? <span data-testid="demo-tag">Example data</span> : <span>Preliminary screening</span>}
            </p>
          )}
        </header>
        <main className="grid" id="content">
          {failure && (
            <div className="cell c-wide cell-body"><div className="error-box" role="alert">
              <p><strong>Something went wrong while {FRIENDLY_STAGE[failure.stage] ?? "working"}.</strong> Please try again.</p>
              <div className="row">
                <button type="button" onClick={failure.retry}>Retry</button>
                <button type="button" onClick={() => { setFailure(null); if (failure.stage === "explain" && confirmed && options && /fyrishov/i.test(confirmed.project.name ?? "")) { setDemo(true); writeSuggestions(confirmed, options, undefined, true); setJudgements(undefined); } else loadSample(); }}>Show the example instead</button>
              </div>
            </div></div>
          )}

          {phase === "results" && result && site && options ? (
            <>
              <Cell title="Your site" className="c-input">
                <div className="cell-body stack">
                  {dirty && <p className="tag">what-if values shown</p>}
                  <SiteData card={confirmed!} onChange={(card, field) => analyse(card, field === "permanent_installations_allowed" ? { format: options.format } : { format: options.format, permanentAllowed: options.permanentAllowed })} />
                  <button type="button" onClick={reset}>New site</button>
                </div>
              </Cell>
              <ModelCell result={result} site={site} options={options} slot={slot} view={view} dirty={dirty}
                onSlot={setSlot} onView={setView} onOptions={changeOptions} onSlide={slide} onFocusSport={focusSport}
                onReset={() => { setSite(structuredClone(confirmed!)); setExplain((s) => ({ ...s, stale: false })); }} />
              <Ledger result={result} focus={focus} onFocus={focusSport} onToggle={(c, on) => changeOptions({ enabledSports: on ? [...options.enabledSports, c] : options.enabledSports.filter((x) => x !== c) })} />
              <Suggestions result={result} explain={explain} selected={selected}
                onSelect={(i) => { setSelected(i); const s = explain.done?.result.suggestions[i]; if (s) showOnModel(s.sports); }}
                onShow={showOnModel}
                onRewrite={() => { run.current++; writeSuggestions(site, options, judgements, demo); }} />
              <Questions explanation={explain.done?.result ?? null} site={site} chat={chat} canAsk={!!health?.hasKey && !demo}
                askNote={demo ? "Questions are not available for the example site." : "Questions are not available right now. You can still change the site details and see the results update."}
                onAsk={ask} onPatch={applyPatch} onDismiss={(p) => setChat((c) => ({ ...c, patches: c.patches.filter((x) => x !== p) }))} />
            </>
          ) : (
            <>
              <Cell title="Your site" className="c-input-start">
                {phase === "extracting" ? (
                  <div className="cell-body">
                    <Flight label="Reading the site" />
                    <p className="small dim" aria-live="polite">Reading your documents…</p>
                    <button type="button" onClick={reset}>Cancel</button>
                  </div>
                ) : (
                  <InputRail busy={false} canRead={canRead} planReader={!!health?.ingest} onSample={loadSample} onDemo={() => read(null, true)} onRead={(r) => read(r, demo && !health?.hasKey)}
                    onManual={(type) => { const useDemo = !!health?.demo; setDemo(useDemo); analyse({ project: { type, permanent_installations_allowed: "unknown" }, zones: [{ ...emptyZone(1), ...(type === "outdoor" ? { name: "Outdoor area", kind: "outdoor_area" as const, setting: "outdoor" as const } : {}) }], shared_support: [], missing: [], conflicts: [], notes: [] }, undefined, useDemo); }} />
                )}
              </Cell>
              {/* Before a site is added: how it works and the sports it is matched against, instead of empty result panels. */}
              <section className="cell c-start" aria-label="How it works">
                <div className="cell-head"><h2>How it works</h2></div>
                <ol className="steps">
                  <li><span className="step-no">1</span><div><strong>Describe or upload</strong><p>Type a few lines about the hall or site, or add its plans and fact sheets. Rough numbers are fine.</p></div></li>
                  <li><span className="step-no">2</span><div><strong>We check the requirements</strong><p>Size, ceiling height, floor and setting are compared with the requirements of the seven federations.</p></div></li>
                  <li><span className="step-no">3</span><div><strong>See what fits</strong><p>A floor plan in 2D and 3D, recommended combinations, open questions, and a report to download.</p></div></li>
                </ol>
                <h3 className="lineup-title">Matched against seven precision sports</h3>
                <ul className="lineup">{data.config.sport_order.filter((c) => data.sports[c]).map((c) => <li key={c}><Swatch code={c} />{data.sports[c]!.name}</li>)}</ul>
              </section>
            </>
          )}
        </main>
        </>)}
        <footer className="footer">
          <p>{FOOTER}</p>
          <details>
            <summary>Limits of this screening</summary>
            <p>{LIMITS}</p>
          </details>
        </footer>
      </div>
      {phase === "results" && result && confirmed && <Report result={result} site={confirmed} explanation={explain.done?.result ?? null} disclaimer={FOOTER} limits={LIMITS} />}
      {reasonsOpen && result && phase === "results" && (
        <>
          <div className="scrim" onClick={() => setReasonsOpen(false)} />
          <aside className="drawer drawer-wide drawer-reasons" role="dialog" aria-modal="true" aria-label={`Details: ${data.sports[focus]?.name ?? focus}`}>
            <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" id="reasons-close" onClick={() => setReasonsOpen(false)}>Close</button></div>
            <Reasons result={result} focus={focus} />
          </aside>
        </>
      )}
      {shownRecord && (
        <>
          <div className="scrim" onClick={() => setRecord(null)} />
          <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h3 id="drawer-title" className="mono">{shownRecord.id}</h3>
              <button type="button" id="drawer-close" onClick={() => setRecord(null)}>Close</button>
            </div>
            <p><strong>{shownRecord.label}</strong> · {data.sports[shownRecord.sport]?.name} · {shownRecord.discipline}</p>
            <p><span className="tag">{shownRecord.importance}</span> <span className="tag">evidence: {shownRecord.evidence}</span></p>
            {shownRecord.source_url && <p><a href={shownRecord.source_url} target="_blank" rel="noreferrer">Open the source page</a></p>}
            <pre>{JSON.stringify(shownRecord, null, 2)}</pre>
          </aside>
        </>
      )}
    </DataContext.Provider>
  );
}
