import { describe, expect, it } from "vitest";
import {
  BUFFER_M, BUILDING_CLEAR, BUILDING_GAP, PARTITION_M, analyze, withWishedBuildings, capOf, defaultOptions, maxFit, pairOf, parseSizes, unitCap, wishedBuildings,
  type EngineOptions, type EngineResult, type Piece, type SiteCard, type Zone,
} from "../src/index.ts";
import { loadData } from "../../server/src/data.ts";

const data = loadData();
const edgeGap = (p: { x: number; y: number; l: number; w: number }, q: { x: number; y: number; l: number; w: number }) =>
  Math.hypot(Math.max(0, q.x - (p.x + p.l), p.x - (q.x + q.l)), Math.max(0, q.y - (p.y + p.w), p.y - (q.y + q.w)));
const space = (L: number, W: number, outdoor = false, buildings?: [number, number][]): Zone => ({
  id: "S", name: outdoor ? "Field" : "Hall", kind: outdoor ? "outdoor_area" : "hall", L, W, ceiling: outdoor ? null : 10,
  setting: outdoor ? "outdoor" : "indoor", stand_sides: 0, field_provenance: {}, ...(buildings ? { buildings } : {}),
});
const site = (z: Zone): SiteCard => ({ project: { type: z.setting === "outdoor" ? "outdoor" : "existing_hall", permanent_installations_allowed: "yes" }, zones: [z], shared_support: [], missing: [], conflicts: [], notes: [] });
const run = (z: Zone, o: Partial<EngineOptions> = {}): EngineResult => {
  const base = { ...defaultOptions(data, "yes"), ...o };
  return analyze(site(z), data, { ...base, enabledSports: o.enabledSports ?? maxFit(site(z), data, base) });
};
const side = (a: string, b: string) => a === b || pairOf(data, a, b).relation === "side_by_side";

/** Every layer (fixed + one evening): inside the space, no overlaps, sports kept apart as the rules say. */
function check(r: EngineResult, wall: number) {
  for (const h of r.plan.halls) {
    const z = r.zones.find((x) => x.id === h.zoneId)!;
    for (const layer of h.slots.map((s): Piece[] => [...h.fixed, ...s])) {
      for (const p of layer) {
        expect(p.x).toBeGreaterThanOrEqual(-1e-6); expect(p.y).toBeGreaterThanOrEqual(-1e-6);
        expect(p.x + p.l).toBeLessThanOrEqual(z.L! + 1e-6); expect(p.y + p.w).toBeLessThanOrEqual(z.W! + 1e-6);
        for (const b of h.buildings ?? []) expect(edgeGap(p, b)).toBeGreaterThanOrEqual(BUILDING_CLEAR - 0.5 - 1e-6);   // grid rounding
      }
      for (let i = 0; i < layer.length; i++) for (let j = i + 1; j < layer.length; j++) {
        const p = layer[i]!, q = layer[j]!;
        expect(edgeGap(p, q)).toBeGreaterThan(0);
        if (!side(p.c, q.c)) expect(edgeGap(p, q)).toBeGreaterThanOrEqual(wall - 1e-6);
      }
    }
  }
}

describe("limits per sport from the size of one unit", () => {
  it("allows up to 10 small units and fewer large ones", () => {
    expect(unitCap([15.5, 8.7])).toBe(10);     // a block of pool tables
    expect(unitCap([15, 12])).toBe(10);        // a shooting range
    expect(unitCap([25, 20])).toBe(4);         // a minigolf course
    expect(unitCap([30, 15])).toBe(5);         // an archery training range
    expect(unitCap([40, 20])).toBe(3);         // a casting field
    expect(unitCap([200, 100])).toBe(2);       // never below 2
  });

  it("keeps a very large field from filling up with dozens of the same sport", () => {
    const r = run(space(300, 200, true));
    for (const [c, u] of Object.entries(r.plan.units!)) expect(u.placed).toBeLessThanOrEqual(capOf({ data, options: r.options }, c));
  });
});

describe("dividing large spaces so more sports fit", () => {
  it("a large hall takes sports that need separate rooms, with partitions between them", () => {
    const r = run(space(100, 60));
    expect(r.options.enabledSports.length).toBeGreaterThanOrEqual(6);
    expect(r.plan.unplaced).toEqual([]);
    expect(r.plan.halls[0]!.sections?.some((s) => s.length > 1)).toBe(true);
    check(r, PARTITION_M);
  });

  it("outdoor areas use wider buffer strips", () => {
    const r = run(space(300, 200, true));
    expect(r.options.enabledSports.length).toBeGreaterThanOrEqual(6);
    check(r, BUFFER_M);
  });

  it("sections are rectangles that do not reach into each other", () => {
    for (const r of [run(space(300, 200, true)), run(space(200, 120, true, [[40, 20], [25, 15]])), run(space(100, 60))]) {
      for (const slot of r.plan.halls[0]!.sections ?? []) {
        for (let i = 0; i < slot.length; i++) for (let j = i + 1; j < slot.length; j++) {
          const a = slot[i]!, b = slot[j]!;
          const overlap = Math.max(0, Math.min(a.x + a.l, b.x + b.l) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.w, b.y + b.w) - Math.max(a.y, b.y));
          expect(overlap, `${a.sports} / ${b.sports}`).toBeLessThan(1e-6);
        }
      }
    }
  });

  it("sports that may share a room on different evenings still get an evening of their own when there is one", () => {
    const r = run(space(100, 60), { enabledSports: ["AR", "CA", "FD"] });
    expect(r.plan.halls[0]!.slots.map((s) => new Set(s.map((p) => p.c)).size)).toEqual([1, 1, 1]);
    expect(r.plan.halls[0]!.sections).toBeUndefined();          // nothing needed dividing
  });

  it("a small hall is never divided", () => {
    const r = run(space(40, 20), { enabledSports: ["PB", "AR"] });
    expect(r.plan.halls[0]!.sections).toBeUndefined();
    for (const layer of r.plan.halls[0]!.slots.map((s) => [...r.plan.halls[0]!.fixed, ...s])) {
      expect(layer.some((p) => p.c === "PB") && layer.some((p) => p.c === "AR")).toBe(false);
    }
  });
});

describe("planned buildings", () => {
  it("are placed on the area, apart from each other, and the sports keep clear of them", () => {
    const r = run(space(150, 100, true, [[40, 20], [30, 15]]));
    const b = r.plan.halls[0]!.buildings!;
    expect(b).toHaveLength(2);
    for (const g of b) { expect(g.x + g.l).toBeLessThanOrEqual(150); expect(g.y + g.w).toBeLessThanOrEqual(100); }
    expect(edgeGap(b[0]!, b[1]!)).toBeGreaterThanOrEqual(BUILDING_GAP - 1e-6);
    expect(r.options.enabledSports.length).toBeGreaterThan(0);
    check(r, BUFFER_M);
  });

  it("are not matched: the free floor shrinks, and the checks say so", () => {
    const without = run(space(150, 100, true), { enabledSports: ["AR"] });
    const withBuilding = run(space(150, 100, true, [[100, 60]]), { enabledSports: ["AR"] });
    const area = (r: EngineResult) => r.perSport.AR!.perZone.S!.checks.find((t) => t.field === "usable_area_m2");
    if (area(without) && area(withBuilding)) expect(area(withBuilding)!.site).toMatch(/free/);
    const rect = withBuilding.perSport.AR!.perZone.S!.checks.find((t) => t.field === "clear_rectangle_m");
    if (rect) expect(rect.site).toMatch(/less 1 building/);
  });

  it("a building larger than the area takes the whole area, as large as it can be", () => {
    const r = run(space(60, 40, true, [[100, 100]]));
    expect(r.plan.halls[0]!.buildings).toEqual([{ x: 0, y: 0, l: 60, w: 40, asked: [100, 100] }]);
    expect(Object.keys(r.plan.units ?? {})).toEqual([]);
  });
});

describe("reading buildings from the description", () => {
  it("finds sizes next to a building word, in English and Swedish", () => {
    expect(wishedBuildings("In this area we will make a building of dimensions 40x20.")).toEqual([[40, 20]]);
    expect(wishedBuildings("Vi bygger två byggnader på 30 x 15 m.")).toEqual([[30, 15], [30, 15]]);
    expect(wishedBuildings("Two buildings of 30x15 and 20 by 10 m")).toEqual([[30, 15], [20, 10]]);
    expect(wishedBuildings("A field of 300 by 200 m where we build a clubhouse of 15 x 10 m")).toEqual([[15, 10]]);
    expect(wishedBuildings("A building of 12.5 x 8 m")).toEqual([[12.5, 8]]);
  });
  it("reads the user's site format: full area first, then the building inside it", () => {
    expect(wishedBuildings("outside/full area:300x200, building inside the area:50x30")).toEqual([[50, 30]]);
    expect(wishedBuildings("Full area: 250 x 180 m. Building inside the area: 40x25 m")).toEqual([[40, 25]]);
    expect(wishedBuildings("Outside area 300 by 200, with a future building of 60 x 20 inside")).toEqual([[60, 20]]);
    expect(wishedBuildings("hela området: 300x200, byggnad inuti området: 50x30")).toEqual([[50, 30]]);
  });
  it("ignores sizes of the site itself", () => {
    expect(wishedBuildings("A former warehouse, 30 by 18 metres, ceiling about 6 m, concrete floor")).toEqual([]);
    expect(wishedBuildings("The hall was built in 1970. It is 40 x 20 m.")).toEqual([]);
    expect(wishedBuildings(undefined)).toEqual([]);
  });
  it("reads a typed list of sizes for the edit field", () => {
    expect(parseSizes("40 x 20, 30x15 m")).toEqual([[40, 20], [30, 15]]);
    expect(parseSizes("none")).toEqual([]);
  });
});

describe("buildings from the description stay inside the main area", () => {
  const card = (zones: Zone[], text: string): SiteCard => ({ ...site(zones[0]!), zones, project: { type: "outdoor", permanent_installations_allowed: "unknown", free_text: text } });
  it("puts them on the largest outdoor area and drops a space the reader made for the building", () => {
    const field = space(200, 120, true);
    const extra: Zone = { ...space(40, 20), id: "B", name: "Clubhouse" };
    const out = withWishedBuildings(card([field, extra], "A field of 200 by 120 m. We will build a clubhouse of 40 x 20 m."));
    expect(out.zones.map((z) => z.id)).toEqual(["S"]);
    expect(out.zones[0]!.buildings).toEqual([[40, 20]]);
  });
  it("the full area is the whole site and outside, even when the reader did not say so", () => {
    const full: Zone = { ...space(300, 200), id: "F", name: "Full area", setting: "unknown" };
    const building: Zone = { ...space(50, 30), id: "B", name: "Additional building" };
    const out = withWishedBuildings(card([building, full], "Full area 300 x 200 m, additional building 50 x 30 m."));
    expect(out.zones.map((z) => z.id)).toEqual(["F"]);
    expect(out.zones[0]).toMatchObject({ L: 300, W: 200, kind: "outdoor_area", setting: "outdoor", buildings: [[50, 30]] });
    const r = analyze(out, data, { ...defaultOptions(data, "yes"), enabledSports: ["MG", "BO", "CA"] });
    expect(r.plan.halls.map((h) => h.zoneId)).toEqual(["F"]);
    expect(r.plan.halls[0]!.buildings).toHaveLength(1);
  });
  it("the description is the baseline: the full area's size comes from the text, whatever the reader made", () => {
    for (const reader of [{ ...space(50, 30), id: "Z", name: "Site" }, { ...space(1, 1), id: "Z", name: "Site", L: null, W: null }] as Zone[]) {
      const out = withWishedBuildings(card([reader], "outside/full area:300x200, building inside the area:50x30"));
      expect(out.zones).toHaveLength(1);
      expect(out.zones[0]).toMatchObject({ L: 300, W: 200, setting: "outdoor", buildings: [[50, 30]] });
      expect(out.zones[0]!.field_provenance!.L!.confirmed).toBe(true);
      const r = analyze(out, data, { ...defaultOptions(data, "yes"), enabledSports: ["MG", "CA"] });
      expect(r.fitting).toBe(true);
      expect(r.plan.halls[0]!.buildings).toHaveLength(1);
    }
  });
  it("only the building's size given: it stays a placeholder and the full area's size is asked for, not guessed", () => {
    const fromBuilding: Zone = { ...space(50, 30), id: "Z", name: "Site" };
    const out = withWishedBuildings(card([fromBuilding], "We will add an additional building of 50 x 30 m."));
    expect(out.zones).toHaveLength(1);
    expect(out.zones[0]).toMatchObject({ L: null, W: null, kind: "outdoor_area", buildings: [[50, 30]] });
    expect(out.missing.join(" ")).toMatch(/full area/);
    expect(analyze(out, data).plan.halls).toEqual([]);                   // nothing is placed in the building
  });
  it("user format with both sizes: the full area stays the whole site, the building is inside it", () => {
    const full: Zone = { ...space(300, 200), id: "F", name: "Full area", setting: "unknown" };
    const extra: Zone = { ...space(50, 30), id: "B", name: "Building" };
    const out = withWishedBuildings(card([full, extra], "outside/full area:300x200, building inside the area:50x30"));
    expect(out.zones).toHaveLength(1);
    expect(out.zones[0]).toMatchObject({ id: "F", L: 300, W: 200, setting: "outdoor", buildings: [[50, 30]] });
    const r = analyze(out, data, { ...defaultOptions(data, "yes"), enabledSports: ["MG", "BO", "CA", "SH"] });
    const b = r.plan.halls[0]!.buildings![0]!;
    expect(b.x).toBeGreaterThan(0); expect(b.y).toBeGreaterThan(0);                      // inside, not on the edge
    expect(b.x + b.l).toBeLessThan(300); expect(b.y + b.w).toBeLessThan(200);
    for (const p of [...r.plan.halls[0]!.fixed, ...r.plan.halls[0]!.slots.flat()]) {
      expect(p.x + p.l).toBeLessThanOrEqual(300); expect(p.y + p.w).toBeLessThanOrEqual(200);   // never outside the full area
      const overlap = Math.max(0, Math.min(p.x + p.l, b.x + b.l) - Math.max(p.x, b.x)) * Math.max(0, Math.min(p.y + p.w, b.y + b.w) - Math.max(p.y, b.y));
      expect(overlap).toBe(0);                                                             // nothing inside the building
    }
  });
  it("a building as large as the site is the site itself, not a placeholder", () => {
    const hall: Zone = { ...space(40, 20), id: "H", name: "Warehouse" };
    const before = card([hall], "A warehouse, 40 by 20 m. The building has a concrete floor.");
    expect(withWishedBuildings(before)).toBe(before);
  });
  it("keeps real halls, and leaves an edited list alone", () => {
    const field = space(200, 120, true);
    const hall: Zone = { ...space(30, 18), id: "H", name: "Sports hall" };
    const out = withWishedBuildings(card([field, hall], "We will build a building of 40 x 20 m."));
    expect(out.zones.map((z) => z.id)).toEqual(["S", "H"]);
    const edited = { ...out, zones: out.zones.map((z) => (z.id === "S" ? { ...z, buildings: [] as [number, number][] } : z)) };
    expect(withWishedBuildings(edited)).toBe(edited);
  });
});
