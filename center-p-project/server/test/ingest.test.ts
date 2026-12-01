/** The bridge to the Python plan reader: response mapping, the request it sends, and the fallback to the built-in reader. */
import { createServer, type IncomingMessage, type Server } from "node:http";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { siteCardSchema } from "../../shared/src/index.ts";

const cv = (value: unknown = null, provenance = "unknown", note: string | null = null) => ({ value, provenance, note });
const card = (name: string, kind: string, over: Record<string, unknown> = {}) => ({
  name, kind,
  setting: cv(), ceiling_height_m: cv(), dimensions_m: cv(), reported_area_m2: cv(), usable_area_m2: cv(), clear_rectangle_m: cv(),
  max_clear_length_m: cv(), water_access: cv(), obstacles: cv(), surface: cv(), alterations: cv(), parking: cv(), available_hours: cv(),
  existing_users: cv(), sport_candidate: cv(), details: {}, missing: [], conflicts: [], ...over,
});
const PARKING = cv("56 parking areas within 500 m (closest 87 m)", "map_data", "OpenStreetMap, surroundings of the location");

/** Shaped like a real /api/chat answer (Fyrishov text + location), plus a plan, a facility card and a store room. */
export const RESPONSE = {
  documents: ["fakta.pdf"],
  user_text: "Hall B: 42 x 21 m",
  location: { raw: "59.8697, 17.6225", kind: "coordinates", lat: 59.8697, lon: 17.6225, note: null },
  map_features: { coordinates: { lat: 59.8697, lng: 17.6225 }, address: { text: "Gamla Uppsalagatan, Uppsala, Sweden" }, osm: {} },
  sites: [
    card("FÖRRÅD", "room", { sport_candidate: cv(false, "derived_from_drawing", "storage room"), parking: PARKING }),
    card("Hall A", "hall", {
      setting: cv("indoor", "stated"), dimensions_m: cv([22.4, 44.6], "measured_from_drawing", "approximate (ca)"),
      usable_area_m2: cv(999, "assumed", "length x width; support spaces not deducted"), sport_candidate: cv(true, "derived_from_drawing", "sports hall"),
      parking: PARKING, missing: ["ceiling_height_m", "available_hours"], conflicts: ["ceiling: 7 m (page 2) vs 8 m (page 3)"],
    }),
    card("Hall B", "hall", {
      setting: cv("indoor", "user_provided"), ceiling_height_m: cv(9.9, "user_provided"), dimensions_m: cv([42, 21], "user_provided"),
      usable_area_m2: cv(860, "stated"), water_access: cv(true, "stated"), surface: cv("floor: sviktande sportgolv", "user_provided"),
      obstacles: cv("columns: inga pelare", "user_provided"), sport_candidate: cv(true, "derived_from_drawing", "sports hall"), parking: PARKING,
      details: { spectators: ["stands: Läktare på ena långsidan [user_provided]"], accessibility: ["lift to stands"] },
      missing: ["available_hours"],
    }),
  ],
  facility: card("Fyrishov", "whole_site", {
    details: { public_transport: ["Bus stop Fyrishov: 116 m [map_data]"], support_spaces: ["changing rooms: 8"] },
    parking: PARKING,
  }),
  plans: [{ file: "fakta.pdf", page: 4, image_type: "floor_plan", title: "Plan 1", spaces: [
    { name: "Hall B", kind: "sports_hall", sport_candidate: true, reason: "sports hall", printed_sizes: "42 x 21 m" },
    { name: "FÖRRÅD", kind: "support", sport_candidate: false, reason: "storage", printed_sizes: null },
  ] }],
  unassigned_facts: ["power_supply: 3-phase 63 A"],
  analyses: {},
  warnings: ["img-4: scale bar and printed sizes differ by 4%"],
};

const read = (req: IncomingMessage) => new Promise<Buffer>((resolve) => { const parts: Buffer[] = []; req.on("data", (d) => parts.push(d)); req.on("end", () => resolve(Buffer.concat(parts))); });
let fake: Server;
let seen: { url: string; form: FormData } | null = null;
let reply: { status: number; body: unknown } = { status: 200, body: RESPONSE };
let ingest: typeof import("../src/input/ingest.ts");
let deadPort = 0;

beforeAll(async () => {
  fake = createServer(async (req, res) => {
    const body = await read(req);
    if (req.url === "/openapi.json") { res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); return; }
    seen = { url: req.url!, form: await new Response(new Uint8Array(body), { headers: { "content-type": req.headers["content-type"]! } }).formData() };
    res.writeHead(reply.status, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.body));
  });
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  // A port that was just free: nothing listens there, like a plan reader that is not started.
  const tmp = createServer();
  await new Promise<void>((resolve) => tmp.listen(0, "127.0.0.1", resolve));
  deadPort = (tmp.address() as { port: number }).port;
  await new Promise((resolve) => tmp.close(resolve));
  process.env.INGEST_URL = `http://127.0.0.1:${(fake.address() as { port: number }).port}/`;
  ingest = await import("../src/input/ingest.ts");
});
afterAll(() => { fake.close(); delete process.env.INGEST_URL; });

const base = { type: "existing_hall" as const, permanent_installations_allowed: "unknown" as const };

describe("plan reader answer -> site card", () => {
  const out = () => ingest.toSiteCard(ingest.ingestResponseSchema.parse(RESPONSE), base);

  it("is a valid site card with the halls first and the store room as a support fact", () => {
    const site = out();
    expect(siteCardSchema.safeParse(site).success).toBe(true);
    expect(site.zones.map((z) => [z.id, z.name])).toEqual([["A", "Hall A"], ["B", "Hall B"]]);
    expect(site.shared_support).toContain("space on the plan: FÖRRÅD (storage room)");
  });

  it("keeps values and says where they came from", () => {
    const [a, b] = out().zones;
    expect(b).toMatchObject({ L: 42, W: 21, ceiling: 9.9, area_m2: 860, water: true, setting: "indoor", surface: "floor: sviktande sportgolv", obstacles: "columns: inga pelare" });
    expect(b!.stands).toBe("stands: Läktare på ena långsidan (typed by user)");
    expect(b!.field_provenance!.ceiling).toEqual({ source: "typed by user", confidence: "high", confirmed: false });
    expect(b!.field_provenance!.area_m2!.source).toBe("document text");
    // Measured on the plan: longer side first, flagged low; an assumed L x W area is left to the engine.
    expect(a).toMatchObject({ L: 44.6, W: 22.4 });
    expect(a!.area_m2).toBeUndefined();
    expect(a!.field_provenance!.L).toMatchObject({ confidence: "low", source: "estimated from drawing, measured with the plan's scale (approximate (ca))" });
  });

  it("collects facility, map and per-hall facts once each", () => {
    const site = out();
    expect(site.shared_support.filter((s) => s.startsWith("parking: 56 parking areas"))).toHaveLength(1);
    expect(site.shared_support).toEqual(expect.arrayContaining([
      "public transport: Bus stop Fyrishov: 116 m (OpenStreetMap)", "support spaces: changing rooms: 8", "Hall B: accessibility: lift to stands",
    ]));
    expect(site.missing).toEqual(["Hall A: clear ceiling height not found", "Hall A: available hours not found", "Hall B: available hours not found"]);
    expect(site.notes).toEqual(expect.arrayContaining([
      "Hall A: sources disagree: ceiling: 7 m (page 2) vs 8 m (page 3)", "Plan read on page 4 of fakta.pdf (Plan 1): Hall B 42 x 21 m; FÖRRÅD (not for sport)",
      "Not tied to a space: power_supply: 3-phase 63 A", "Reader: img-4: scale bar and printed sizes differ by 4%", "Address from OpenStreetMap: Gamla Uppsalagatan, Uppsala, Sweden",
    ]));
    expect(site.project.location).toEqual({ lat: 59.8697, lng: 17.6225 });
  });

  it("gives an empty site when only a location was read", () => {
    const site = ingest.toSiteCard(ingest.ingestResponseSchema.parse({ ...RESPONSE, sites: [], facility: null, plans: [] }), { ...base, type: "outdoor", location: { lat: 1, lng: 2 } });
    expect(site.zones).toMatchObject([{ id: "Z1", kind: "outdoor_area", setting: "outdoor" }]);
    expect(site.project.location).toEqual({ lat: 1, lng: 2 });
  });
});

describe("request to the plan reader", () => {
  it("sends PDFs and images in their own fields, WebP as PNG, with text and location", async () => {
    reply = { status: 200, body: RESPONSE };
    const pdf = Buffer.from("%PDF-1.4\n%fake\n");
    const webp = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).webp().toBuffer();
    const messages: string[] = [];
    const out = await ingest.ingestSite([{ name: "fakta.pdf", data: pdf }, { name: "plan.webp", data: webp }], " Hall B ", { ...base, location: { lat: 59.8697, lng: 17.6225 } }, (m) => messages.push(m));
    expect(seen!.url).toBe("/api/chat/upload");
    expect((seen!.form.get("pdfs") as File).name).toBe("fakta.pdf");
    const image = seen!.form.get("images") as File;
    expect([image.name, image.type]).toEqual(["plan.png", "image/png"]);
    expect(Buffer.from(await image.arrayBuffer()).subarray(1, 4).toString()).toBe("PNG");
    expect(seen!.form.get("text")).toBe("Hall B");
    expect(seen!.form.get("location")).toBe("59.8697, 17.6225");
    expect(out.siteCard.zones).toHaveLength(2);
    expect(messages.join("\n")).toMatch(/OpenStreetMap[\s\S]*Plan reader: 3 space\(s\), 1 plan\(s\)/);
  });

  it("reports input errors and treats other failures as 'use the built-in reader'", async () => {
    reply = { status: 422, body: { detail: "x.pdf: expected a PDF in the 'pdfs' field" } };
    await expect(ingest.ingestSite([], "text", base)).rejects.toThrow("The plan reader rejected the input: x.pdf: expected a PDF");
    reply = { status: 500, body: { detail: "boom" } };
    await expect(ingest.ingestSite([], "text", base)).rejects.toBeInstanceOf(ingest.IngestUnavailable);
    reply = { status: 200, body: { sites: "nope" } };
    await expect(ingest.ingestSite([], "text", base)).rejects.toBeInstanceOf(ingest.IngestUnavailable);
    await expect(ingest.ingestSite([{ name: "a.txt", data: Buffer.from("hello") }], "", base)).rejects.toThrow("only PDF, PNG, JPEG and WebP");
  });

  it("falls back to the built-in reader through /api/extract when the service is down", async () => {
    const { config } = await import("../src/config.ts");
    const { setTransport } = await import("../src/llm/client.ts");
    const { createApp } = await import("../src/app.ts");
    const url = config.ingest.url;
    config.ingest.url = `http://127.0.0.1:${deadPort}`;
    const draft = { project_name: null, municipality: null, zones: [{ name: "Hall 1", kind: "hall", fields: [{ field: "L", value: "30", unit: "m", source: "typed by user", file: null, page: null, confidence: "high", evidence_quote: null }] }], shared_support: [], conflicts: [], missing: [], notes: [] };
    setTransport(async () => ({ text: JSON.stringify(draft), toolCalls: [], timing: { stage: "extract", model: "fake", ms: 1 } }));
    const server = createApp().listen(0);
    try {
      const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      expect(await (await fetch(`${at}/api/health`)).json()).toMatchObject({ ingest: false });
      const form = new FormData();
      form.set("text", "A hall, 30 m long");
      const sse = await (await fetch(`${at}/api/extract`, { method: "POST", body: form })).text();
      expect(sse).toContain("The plan reader is not running. Using the built-in reader.");
      expect(sse).toContain('"reader":"built-in"');
      expect(sse).toContain('"L":30');
    } finally {
      server.close();
      setTransport(null);
      config.ingest.url = url;
    }
  });
});
