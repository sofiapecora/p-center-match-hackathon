import { existsSync, readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { analyze, buildFallback, buildEngineData, defaultOptions, fromSample, getRecords, parseLocation, testGate, validateData, type ExplainResult, type Rec, type Zone } from "../../shared/src/index.ts";
import { ROOT, loadData, loadRaw, readJson } from "../src/data.ts";
import { validateExplanation, numbersIn } from "../src/llm/validate.ts";
import { retrieve } from "../src/llm/context.ts";
import { setTransport, type LlmRequest } from "../src/llm/client.ts";
import { explain } from "../src/llm/explain.ts";
import { extractSite } from "../src/llm/extract.ts";
import { judgeTextRecords } from "../src/llm/judge.ts";
import { answer } from "../src/llm/ask.ts";
import { preparePdf } from "../src/input/pdf.ts";
import { detectKind, prepareImage } from "../src/input/files.ts";
import { mergeDrafts } from "../src/input/merge.ts";
import { demoExtraction } from "../src/demo/index.ts";
import { createApp } from "../src/app.ts";

const data = loadData();
const site = fromSample(readJson("samples/site_card_fyrishov.json"));
const engine = analyze(site, data);
const records = retrieve(data, engine).records;
const ctx = { data, site, engine, records };
// The fact sheet is not in the repository (not licensed for republication). Tests that need it are skipped without it.
const samplePath = `${ROOT}samples/Faktablad-Hall-A-och-B.pdf`;
const hasSample = existsSync(samplePath);
const samplePdf = hasSample ? readFileSync(samplePath) : Buffer.alloc(0);
const timing = { stage: "t", model: "fake", ms: 1 };
const reply = (value: unknown) => ({ text: typeof value === "string" ? value : JSON.stringify(value), toolCalls: [], timing });

/** A small, clean model answer built on real records. */
function cleanOutput(): ExplainResult {
  const contact = data.sports.AR!.federation.contact_person;
  return {
    suggestions: engine.candidates.slice(0, 2).map((c, i) => ({
      rank: i + 1, sports: c.sports, headline: "Shared use of two halls", schedule_note: "Movable sports use different evenings.",
      why_fits: [{ text: "Hall B has a 9.9 m ceiling and archery needs at least 3 m [AR-ceiling-001].", record_ids: ["AR-ceiling-001"] }],
      conflicts_and_missing: [{ text: "Permission for fixed installations is not known.", record_ids: [] }],
      verify: [{ text: "Check the sight lines [AR-obstacles-001].", record_ids: ["AR-obstacles-001"], ask: contact }],
      confidence: "low" as const,
    })),
    site_questions: [],
  };
}

describe("data", () => {
  it("passes validation", () => expect(validateData(loadRaw())).toEqual([]));
  it("rejects a dangling record id and a duplicate id", () => {
    const raw = loadRaw();
    raw.requirements.records.push({ ...raw.requirements.records[0], related_record_ids: ["XX-nothing-001"] });
    expect(validateData(raw).join("\n")).toMatch(/duplicate record id[\s\S]*unknown record id XX-nothing-001/);
  });
});

describe("gates", () => {
  const zone: Zone = { id: "z", name: "z", kind: "hall", L: 40, W: 20, ceiling: 5, setting: "indoor", water: true, stand_sides: 0 };
  const gate = (site_field: string, op: string, value: unknown, extra: object = {}) =>
    ({ id: "T", gate: { site_field, op, value, strength: "hard", ...extra } }) as unknown as Rec;
  const cases: [string, string, unknown, unknown, Partial<Zone>][] = [
    ["ceiling_height_m", ">=", 3, 6, { ceiling: null }],
    ["clear_rectangle_m", "fits", [20, 40], [50, 30], { L: null }],
    ["usable_area_m2", ">=", 800, 801, { W: null }],
    ["max_clear_length_m", ">=", 40, 41, { L: null }],
    ["setting", "==", "indoor", "outdoor", { setting: "unknown" }],
  ];
  for (const [field, op, pass, fail, unknown] of cases)
    it(`${field}: pass, fail and unknown`, () => {
      expect(testGate(gate(field, op, pass), zone)!.result).toBe("pass");
      expect(testGate(gate(field, op, fail), zone)!.result).toBe("fail");
      expect(testGate(gate(field, op, pass), { ...zone, ...unknown })!.result).toBe("unknown");
    });
  it("water access and unpublished thresholds", () => {
    expect(testGate(gate("water_access", "==", true), zone)!.result).toBe("pass");
    expect(testGate(gate("water_access", "==", true), { ...zone, water: false })!.result).toBe("fail");
    expect(testGate(gate("water_access", "==", true), { ...zone, water: null })!.result).toBe("unknown");
    expect(testGate(gate("ceiling_height_m", "threshold_unknown", null), zone)!.result).toBe("unknown");
  });
  it("applies_if skips the other setting", () => expect(testGate(gate("ceiling_height_m", ">=", 3, { applies_if: { setting: "outdoor" } }), zone)).toBeNull());
  it("an alternative group passes if any member passes", () => {
    const narrow = structuredClone(site);
    for (const z of narrow.zones) z.W = 16; // 40 x 20 fails, 30 x 15 passes
    expect(analyze(narrow, data).perSport.AR!.verdict).toBe("WI");
  });
});

describe("engine safety", () => {
  it("unconfirmed values never drive a verdict", () => {
    const draft = structuredClone(site);
    for (const z of draft.zones) z.field_provenance!.ceiling!.confirmed = false;
    const r = analyze(draft, data);
    expect(r.perSport.AR!.verdict).toBe("MI");
    expect(r.zones[0]!.ceiling).toBeNull();
  });
  it("judgements can only downgrade", () => {
    const low = structuredClone(site);
    for (const z of low.zones) z.ceiling = 2.7;
    const passAll = analyze(low, data, undefined, [{ recordId: "AR-obstacles-001", status: "pass", reason: "", siteField: "" }]);
    expect(passAll.perSport.AR!.verdict).toBe("NS");
    const failed = analyze(site, data, undefined, [{ recordId: "AR-obstacles-001", status: "fail", reason: "columns", siteField: "obstacles" }]);
    expect(failed.perSport.AR!.verdict).toBe("NS");
    expect(failed.candidates.some((c) => c.sports.includes("AR"))).toBe(false);
    expect(analyze(site, data, undefined, [{ recordId: "AR-obstacles-001", status: "unknown", reason: "", siteField: "" }]).perSport.AR!.verdict).toBe("MI");
  });
  it("outdoor sites get verdicts and are fitted as open ground", () => {
    const field = { ...structuredClone(site), zones: [{ id: "O", name: "Park", kind: "outdoor_area" as const, L: 130, W: 100, setting: "outdoor" as const, stand_sides: 0 as const }] };
    const r = analyze(field, data);
    expect(r.fitting).toBe(true);
    expect(r.plan.halls.map((h) => h.zoneId)).toEqual(["O"]);
    expect(r.perSport.PB!.verdict).toBe("NS");
    expect(r.candidates.some((c) => c.sports.length > 1)).toBe(true);
  });
  it("a new sport is a data change only (dummy sport XX)", () => {
    const raw = loadRaw();
    raw.requirements.sports.XX = { name: "Dummy sport", federation: { name: "Dummy federation", contact_person: "Test Person", email: "test@example.org" } };
    raw.requirements.records.push({ ...raw.requirements.records.find((r: Rec) => r.id === "AR-ceiling-001"), id: "XX-ceiling-001", sport: "XX", related_record_ids: [] });
    raw.layout.variants.XX = [{ key: "XX-1", name: "Dummy", rect_m: [10, 10], permanent: false, derived: true, how: "test", checks: ["XX-ceiling-001"], basis: [], floor_rule: null, verify: [] }];
    for (const code of data.config.sport_order) raw.layout.pairs[`${code}-XX`] = { pair: [code, "XX"], relation: "time_share", conditional: false, note: "test", ids: [] };
    expect(validateData(raw)).toEqual([]);
    const extended = buildEngineData(raw);
    const r = analyze(site, extended, { ...defaultOptions(extended), enabledSports: ["AR", "XX"] });
    expect(r.perSport.XX!.verdict).toBe("WI");
    expect(r.plan.halls.some((h) => h.slots.flat().some((p) => p.c === "XX"))).toBe(true);
  });
});

describe("retrieval", () => {
  it("stays under budget and sends no context records", () => {
    const out = getRecords({ data, result: engine });
    expect(out.approxTokens).toBeLessThanOrEqual(15500);
    expect(out.records.every((r) => data.records.find((x) => x.id === r.id)!.use !== "context")).toBe(true);
  });
  it("a Not suitable sport contributes one record", () => {
    const low = structuredClone(site);
    for (const z of low.zones) z.ceiling = 2.7;
    const r = analyze(low, data);
    const out = getRecords({ data, result: r, sports: ["AR", "PB"] });
    expect(out.records.filter((x) => x.sport === "AR").map((x) => x.id)).toEqual(["AR-ceiling-001"]);
  });
});

describe("validator", () => {
  const broken = (edit: (o: ExplainResult) => void) => { const o = cleanOutput(); edit(o); return validateExplanation(o, ctx).join("\n"); };
  it("accepts clean output", () => expect(validateExplanation(cleanOutput(), ctx)).toEqual([]));
  it("accepts the fallback explanation", () => expect(validateExplanation(buildFallback(data, engine), ctx)).toEqual([]));
  it("rejects an unknown id", () => expect(broken((o) => o.suggestions[0]!.why_fits[0]!.record_ids.push("AR-made-up-999"))).toMatch(/unknown record id/));
  it("rejects an unknown id inside the text", () => expect(broken((o) => (o.suggestions[0]!.headline = "See [AR-fake-001]"))).toMatch(/unknown record id/));
  it("rejects a wrong number", () => expect(broken((o) => (o.suggestions[0]!.why_fits[0]!.text = "Archery needs 3.5 m [AR-ceiling-001]."))).toMatch(/number 3.5/));
  it("rejects an invented number with no citation", () => expect(broken((o) => (o.suggestions[0]!.schedule_note = "Allow 45 minutes to change over."))).toMatch(/number 45/));
  it("rejects a banned word", () => expect(broken((o) => (o.suggestions[0]!.headline = "The optimal mix"))).toMatch(/banned word/));
  it("rejects a sport outside the candidates", () => expect(broken((o) => (o.suggestions[0]!.sports = ["PB", "BO", "SH"]))).toMatch(/not one of the engine candidates/));
  it("rejects a verdict upgrade attempt", () => {
    expect(broken((o) => ((o.suggestions[0] as any).verdict = "WI"))).toMatch(/verdicts come only from the engine/);
    expect(broken((o) => (o.suggestions[0]!.headline = "Billiards is worth investigating"))).toMatch(/verdict label/);
  });
  it("rejects an invented contact", () => expect(broken((o) => (o.suggestions[0]!.verify[0]!.ask = "Anna Svensson, anna@example.com"))).toMatch(/must be a contact/));
  it("normalises Swedish numbers", () => expect(numbersIn("9,9 m, 1 200 m², 2,005 seats")).toEqual([9.9, 1200, 2005]));
});

describe("model flows with a fake model", () => {
  afterEach(() => setTransport(null));

  it("uses a valid answer", async () => {
    setTransport(async () => reply(cleanOutput()));
    expect((await explain(data, site, engine)).source).toBe("llm");
  });
  it("retries once and then falls back", async () => {
    const calls: LlmRequest[] = [];
    const bad = cleanOutput();
    bad.suggestions[0]!.headline = "Guaranteed fit";
    setTransport(async (r) => { calls.push(r); return reply(bad); });
    const out = await explain(data, site, engine);
    expect(calls).toHaveLength(2);
    expect(String(calls[1]!.messages[0]!.content)).toMatch(/banned word/);
    expect(out.source).toBe("fallback");
    expect(validateExplanation(out.result, ctx)).toEqual([]);
  });
  it("treats unanswered text records as unknown and ignores extra ids", async () => {
    setTransport(async () => reply({ checks: [{ recordId: "SH-made-up-001", status: "pass", reason: "", siteField: "" }] }));
    const { judgements } = await judgeTextRecords(data, engine, []);
    expect(judgements.length).toBeGreaterThan(0);
    expect(judgements.every((j) => j.status === "unknown")).toBe(true);
  });
  it("proposes a patch without changing the site card", async () => {
    const before = JSON.stringify(site);
    setTransport(async () => ({ text: "I have proposed the new ceiling height.", timing, toolCalls: [
      { name: "propose_site_patch", input: { zoneId: "B", field: "ceiling", value: "8.2" } },
      { name: "propose_site_patch", input: { zoneId: "nowhere", field: "ceiling", value: "1" } },
    ] }));
    const out = await answer(data, site, engine, [{ role: "user", content: "The ceiling in Hall B is 8.2 m" }]);
    expect(out.patches).toEqual([{ zoneId: "B", field: "ceiling", value: "8.2", source: "typed in chat" }]);
    expect(JSON.stringify(site)).toBe(before);
  });
  it("covers every sport in a follow-up and forbids verdict labels in the prompt", async () => {
    const calls: LlmRequest[] = [];
    setTransport(async (r) => { calls.push(r); return reply("Ask the federation contact."); });
    await answer(data, site, engine, [{ role: "user", content: "What other sports can I add?" }]);
    const system = calls[0]!.system.map((b) => b.text).join(" ");
    expect(system).toContain("Never write the three verdict labels");
    for (const code of engine.sportOrder) {
      expect(system).toContain(`"sport":"${code}"`);
      expect(String(calls[0]!.messages[0]!.content)).toContain(data.sports[code]!.federation.contact_person);
    }
  });
  it.skipIf(!hasSample)("extracts the Fyrishov PDF into an unconfirmed card (hand-written model fixture)", async () => {
    const draft = readJson("server/src/demo/fyrishov_draft.json");
    let sent: LlmRequest | null = null;
    setTransport(async (r) => { sent = r; return reply(draft); });
    const { siteCard } = await extractSite([{ name: "Faktablad-Hall-A-och-B.pdf", data: samplePdf }], "", { type: "existing_hall", permanent_installations_allowed: "unknown" });
    const hall = (id: string) => siteCard.zones.find((z) => z.id === id)!;
    expect([hall("B").L, hall("B").W, hall("B").ceiling]).toEqual([42, 21, 9.9]);
    expect([hall("A").L, hall("A").W, hall("A").ceiling]).toEqual([44, 22, 9.6]);
    // The quotes really are on page 1 of the PDF, so confidence stays high.
    expect(hall("B").field_provenance!.ceiling).toMatchObject({ confidence: "high", confirmed: false, source: "page 1 of Faktablad-Hall-A-och-B.pdf" });
    expect((sent!.messages[0]!.content as { type: string }[])[0]!.type).toBe("document");
    expect(analyze(siteCard, data).perSport.AR!.verdict).toBe("MI");
  }, 60000);
});

describe("inputs", () => {
  it("lowers confidence when a quote is not on the page", () => {
    const draft = readJson("server/src/demo/fyrishov_draft.json");
    const card = mergeDrafts([{ draft, pages: [1, 2], pageText: new Map([[1, "x".repeat(100)]]) }], { type: "existing_hall", permanent_installations_allowed: "unknown" });
    expect(card.zones[0]!.field_provenance!.L!.confidence).toBe("low");
  });
  it("leaves a disputed value empty and records a conflict", () => {
    const one = demoDraft("42"), two = demoDraft("45");
    const card = mergeDrafts([{ draft: one }, { draft: two }], { type: "existing_hall", permanent_installations_allowed: "unknown" });
    expect(card.zones[0]!.L).toBeUndefined();
    expect(card.conflicts[0]!.candidates.map((c) => c.value)).toEqual(["42", "45"]);
  });
  function demoDraft(length: string) {
    return { project_name: null, municipality: null, shared_support: [], conflicts: [], missing: [], notes: [], zones: [{ name: "Hall B", kind: "hall" as const, fields: [
      { field: "L" as const, value: length, unit: "m", source: "typed by user", file: null, page: null, confidence: "high" as const, evidence_quote: null }] }] };
  }
  it.skipIf(!hasSample)("triages a shuffled 120-page PDF and keeps original page numbers", async () => {
    const source = await PDFDocument.load(samplePdf);
    const big = await PDFDocument.create();
    for (let i = 0; i < 60; i++) for (const p of await big.copyPages(source, i % 2 ? [1, 0] : [0, 1])) big.addPage(p);
    const messages: string[] = [];
    const out = await preparePdf(Buffer.from(await big.save()), (m) => messages.push(m));
    expect(out.pageCount).toBe(120);
    expect(out.direct).toBe(false);
    expect(out.chunks.every((c) => c.pages.length <= 15)).toBe(true);
    expect(out.selected.some((p) => /takhöjd/i.test(out.pageText.get(p)!))).toBe(true);
    expect(messages.some((m) => /Reading page \d+ of 120/.test(m))).toBe(true);
  }, 180000);
  it("detects types by magic bytes and downsizes images", async () => {
    expect(detectKind(Buffer.from("%PDF-1.7"))).toBe("pdf");
    expect(detectKind(Buffer.from("MZ not an image"))).toBeNull();
    const png = await sharp({ create: { width: 4000, height: 1000, channels: 3, background: "#888" } }).png().toBuffer();
    const meta = await sharp((await prepareImage(png)).data).metadata();
    expect([meta.width, meta.height]).toEqual([1568, 392]);
  });
  it("reads coordinates and map links", () => {
    expect(parseLocation("59.8586, 17.6389")).toEqual({ lat: 59.8586, lng: 17.6389 });
    expect(parseLocation("https://www.google.com/maps/@59.85,17.63,15z")).toEqual({ lat: 59.85, lng: 17.63 });
    expect(parseLocation("https://www.openstreetmap.org/?mlat=59.8697&mlon=17.6225#map=17/59.8/17.6")).toEqual({ lat: 59.8697, lng: 17.6225 });
    expect(parseLocation("https://www.openstreetmap.org/#map=16/59.8697/17.6225")).toEqual({ lat: 59.8697, lng: 17.6225 });
    expect(parseLocation("Uppsala")).toBeNull();
  });
  it("demo extraction matches the sample dimensions", () => {
    const card = demoExtraction().siteCard;
    expect(card.zones.map((z) => [z.id, z.L, z.W, z.ceiling])).toEqual(site.zones.map((z) => [z.id, z.L, z.W, z.ceiling]));
  });
});

describe("api", () => {
  it("serves health without the key and analyses the sample", async () => {
    const server = createApp().listen(0);
    try {
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      process.env.ANTHROPIC_API_KEY = "sk-test-secret";
      const health = await (await fetch(`${base}/api/health`)).text();
      delete process.env.ANTHROPIC_API_KEY;
      expect(health).toContain('"hasKey":true');
      expect(health).not.toContain("sk-test-secret");
      const response = await fetch(`${base}/api/analyze`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ siteCard: site }) });
      const body = await response.json() as any;
      expect(Object.fromEntries(Object.entries(body.engine.perSport).map(([c, s]: any) => [c, s.verdict]))).toEqual({ PB: "MI", AR: "WI", BO: "MI", MG: "MI", CA: "WI", FD: "MI", SH: "MI" });
      const demo = await (await fetch(`${base}/api/explain`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ siteCard: site, demo: true }) })).text();
      expect(demo).toContain('"source":"demo"');
    } finally {
      server.close();
    }
  });
});
