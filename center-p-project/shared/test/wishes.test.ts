import { describe, expect, it } from "vitest";
import { analyze, defaultOptions, fromSample, wishedCounts } from "../src/index.ts";
import { loadData, readJson } from "../../server/src/data.ts";

const data = loadData();

describe("units asked for in the user's text", () => {
  it("reads numbers next to sport words, in English and Swedish", () => {
    expect(wishedCounts("I want two archery fields", data)).toEqual({ AR: 2 });
    // "3 boulebanor" = 3 pistes; one boule unit is a block of 4 pistes -> 1 block
    expect(wishedCounts("Vi vill ha två bågskyttebanor och 3 boulebanor", data)).toEqual({ AR: 2, BO: 1 });
    expect(wishedCounts("two boule blocks", data)).toEqual({ BO: 2 });
    expect(wishedCounts("room for 2x casting and four shooting ranges", data)).toEqual({ CA: 2, SH: 4 });
  });
  it("turns tables, pistes and lanes into blocks", () => {
    expect(wishedCounts("we need 12 pool tables", data)).toEqual({ PB: 2 });     // a unit is 6 tables
    expect(wishedCounts("20 shooting lanes", data)).toEqual({ SH: 2 });          // a unit is 10 lanes
  });
  it("ignores numbers that are not about a sport", () => {
    expect(wishedCounts("A hall, 42 by 21 metres, ceiling 9 m, built 1985", data)).toEqual({});
    expect(wishedCounts("", data)).toEqual({});
  });
  it("places exactly the units asked for in the description", () => {
    const site = fromSample(readJson("samples/site_card_fyrishov.json"));
    site.zones[0]!.L = 62; site.zones[0]!.W = 31;                                 // room for up to 4 ranges
    const counts = wishedCounts("I want two archery fields", data);
    const r = analyze(site, data, { ...defaultOptions(data), enabledSports: ["AR"], counts });
    expect(r.plan.units!.AR).toMatchObject({ placed: 2, requested: 2 });
  });
});
