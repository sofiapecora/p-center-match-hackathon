import { describe, expect, it } from "vitest";
import { analyze, defaultOptions, fromSample, type EngineOptions, type Piece, type SiteCard } from "../src/index.ts";
import { tile } from "../src/engine/fill.ts";
import { loadData, readJson } from "../../server/src/data.ts";

const data = loadData();
const sample = (): SiteCard => fromSample(readJson("samples/site_card_fyrishov.json"));
const opts = (o: Partial<EngineOptions> = {}): EngineOptions => ({ ...defaultOptions(data), ...o });
const GAP = data.config.gap_m;

const overlaps = (a: Piece, b: Piece) => a.x < b.x + b.l && b.x < a.x + a.l && a.y < b.y + b.w && b.y < a.y + a.w;

/** No two pieces that share the floor at the same time may overlap, and all stay inside the hall. */
function assertValid(site: SiteCard, o: EngineOptions) {
  const r = analyze(site, data, o);
  for (const plan of [r.plan, ...r.candidates.map((c) => c.plan)]) {
    for (const h of plan.halls) {
      const z = r.zones.find((zz) => zz.id === h.zoneId)!;
      for (const layer of h.slots.map((s) => [...h.fixed, ...s])) {
        for (const p of layer) {
          expect(p.x).toBeGreaterThanOrEqual(-1e-6);
          expect(p.y).toBeGreaterThanOrEqual(-1e-6);
          expect(p.x + p.l).toBeLessThanOrEqual(z.L! + 1e-6);
          expect(p.y + p.w).toBeLessThanOrEqual(z.W! + 1e-6);
        }
        for (let i = 0; i < layer.length; i++) for (let j = i + 1; j < layer.length; j++) expect(overlaps(layer[i]!, layer[j]!)).toBe(false);
      }
    }
  }
  return r;
}

describe("tiling identical units", () => {
  it("fills a hall with a grid, gap between units", () => {
    expect(tile(62, 31, 30, 15, 1)).toHaveLength(4);          // 2 x 2 archery ranges exactly
    // 1 m short for a 2 x 2 grid, but 3 still fit (e.g. three ranges turned, side by side)
    expect(tile(60, 31, 30, 15, 1)).toHaveLength(3);
    expect(tile(44, 22, 30, 15, 1)).toHaveLength(1);
  });
  it("mixes orientations when that fits more", () => {
    // 15.5 x 8.7 blocks in 44 x 22: a plain grid fits 4, a two-block pattern fits 5
    const plain = Math.max(Math.floor(45 / 16.5) * Math.floor(23 / 9.7), Math.floor(45 / 9.7) * Math.floor(23 / 16.5));
    expect(plain).toBe(4);
    expect(tile(44, 22, 15.5, 8.7, 1)).toHaveLength(5);
  });
  it("returns nothing when the unit does not fit at all", () => {
    expect(tile(20, 10, 30, 15, 1)).toEqual([]);
  });
});

describe("units per sport in the engine", () => {
  it("auto fills each placed sport as far as the floor allows", () => {
    const r = assertValid(sample(), opts({ permanentAllowed: "yes", enabledSports: ["PB"] }));
    expect(r.plan.units!.PB).toEqual({ placed: 5, requested: null });
  });

  it("places exactly the number asked for", () => {
    const r = assertValid(sample(), opts({ permanentAllowed: "yes", enabledSports: ["PB"], counts: { PB: 2 } }));
    expect(r.plan.units!.PB).toEqual({ placed: 2, requested: 2 });
  });

  it("reports a shortfall instead of hiding it", () => {
    const r = assertValid(sample(), opts({ permanentAllowed: "yes", enabledSports: ["PB"], counts: { PB: 9 } }));
    expect(r.plan.units!.PB).toEqual({ placed: 5, requested: 9 });
  });

  it("puts several archery ranges into the hall where they fit", () => {
    const site = sample();
    const big = site.zones[0]!;
    big.L = 62; big.W = 31;                                       // room for 2 x 2 ranges of 30 x 15 m
    const r = assertValid(site, opts({ enabledSports: ["AR"], counts: { AR: 3 } }));
    const hall = r.plan.halls.find((h) => h.slots.some((s) => s.length === 3))!;
    expect(hall.zoneId).toBe(big.id);
    expect(r.plan.units!.AR).toEqual({ placed: 3, requested: 3 });
  });

  it("keeps verdicts and suggested sports the same as with one unit", () => {
    const auto = analyze(sample(), data, opts());
    const one = analyze(sample(), data, opts({ counts: Object.fromEntries(Object.keys(data.variants).map((c) => [c, 1])) }));
    expect(auto.candidates.map((c) => c.sports)).toEqual(one.candidates.map((c) => c.sports));
    expect(Object.values(auto.perSport).map((s) => s.verdict)).toEqual(Object.values(one.perSport).map((s) => s.verdict));
  });

  it("never overlaps pieces in any scenario", () => {
    for (const permanentAllowed of ["yes", "unknown", "no"] as const) assertValid(sample(), opts({ permanentAllowed }));
  });
});

describe("given numbers: stable, clustered, nothing else grows", () => {
  const big = () => { const s = sample(); s.zones[0]!.L = 62; s.zones[0]!.W = 31; return s; };
  const slotPieces = (r: ReturnType<typeof analyze>, c: string) => r.plan.halls.flatMap((h) => h.slots.flat()).filter((p) => p.c === c);

  it("adding a unit keeps the units that were there in place", () => {
    const one = slotPieces(analyze(big(), data, opts({ enabledSports: ["AR"], counts: { AR: 1 } })), "AR");
    const two = slotPieces(analyze(big(), data, opts({ enabledSports: ["AR"], counts: { AR: 2 } })), "AR");
    const three = slotPieces(analyze(big(), data, opts({ enabledSports: ["AR"], counts: { AR: 3 } })), "AR");
    expect(two.slice(0, 1)).toEqual(one);
    expect(three.slice(0, 2)).toEqual(two);
  });

  it("with given numbers, sports without a number get one unit instead of filling the hall", () => {
    const r = assertValid(sample(), opts({ permanentAllowed: "yes", enabledSports: ["PB", "AR"], counts: { AR: 1 }, fillRest: "one" }));
    expect(r.plan.units!.PB).toEqual({ placed: 1, requested: 1 });
    const auto = analyze(sample(), data, opts({ permanentAllowed: "yes", enabledSports: ["PB", "AR"], counts: { AR: 1 } }));
    expect(auto.plan.units!.PB!.placed).toBe(5);                                  // default: as many as fit
  });

  it("units of one sport stay next to each other", () => {
    const r = assertValid(sample(), opts({ permanentAllowed: "yes", enabledSports: ["PB"], counts: { PB: 4 } }));
    const pieces = r.plan.halls.flatMap((h) => h.fixed).filter((p) => p.c === "PB");
    expect(pieces).toHaveLength(4);
    const gapTo = (p: Piece, q: Piece) => Math.hypot(Math.max(0, q.x - (p.x + p.l), p.x - (q.x + q.l)), Math.max(0, q.y - (p.y + p.w), p.y - (q.y + q.w)));
    for (const p of pieces) expect(Math.min(...pieces.filter((q) => q !== p).map((q) => gapTo(p, q)))).toBeLessThanOrEqual(GAP + 0.5);
  });
});
