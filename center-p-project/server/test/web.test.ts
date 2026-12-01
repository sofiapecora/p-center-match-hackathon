import { afterEach, describe, expect, it, vi } from "vitest";
import { buildJobs } from "../src/llm/extract.ts";
import { fetchWebSources, parseUrls, WebFetchError } from "../src/input/web.ts";

const PAGE = { name: "fyrishov.se/idrott/hallar/hall-b", text: "Golv\n42 x 21 meter, sviktande sportgolv. (882 kvm)\nTak\nFri takhöjd 9,9 meter." };

afterEach(() => vi.unstubAllGlobals());

describe("website links", () => {
  it("keeps only http(s) links, without duplicates", () => {
    expect(parseUrls("https://a.se/x\nhttp://b.se, ftp://c.se  https://a.se/x  hallå")).toEqual(["https://a.se/x", "http://b.se"]);
    expect(parseUrls(undefined)).toEqual([]);
  });

  it("reads a web page as a one-page document named after its address", async () => {
    const jobs = await buildJobs([], "", () => {}, [PAGE]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.meta.file).toBe("fyrishov.se_idrott_hallar_hall-b");
    expect(jobs[0]!.meta.pages).toEqual([1]);
    expect(jobs[0]!.meta.pageText?.get(1)).toContain("Fri takhöjd 9,9 meter");    // quotes are checked against it
    const block = jobs[0]!.content[0] as { type: string; text: string };
    expect(block.text).toContain("<web_page>");
  });

  it("gets pages and linked files from the Python backend", async () => {
    const pdf = Buffer.from("%PDF-1.4 fake");
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toMatch(/\/api\/web\/fetch$/);
      expect(JSON.parse(String(init.body))).toEqual({ urls: ["https://fyrishov.se/idrott/hallar/hall-b/"] });
      return new Response(JSON.stringify({
        pages: [PAGE], files: [{ name: "fyrishov.se/faktablad.pdf", kind: "pdf", data_b64: pdf.toString("base64") }], warnings: [],
      }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const out = await fetchWebSources(["https://fyrishov.se/idrott/hallar/hall-b/"]);
    expect(out.pages[0]!.name).toBe(PAGE.name);
    expect(out.files[0]!.data.equals(pdf)).toBe(true);
  });

  it("explains when the Python service is not running", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    await expect(fetchWebSources(["https://a.se"])).rejects.toThrow(WebFetchError);
    await expect(fetchWebSources(["https://a.se"])).rejects.toThrow(/Python service/);
  });

  it("passes on the backend's reason for a refused link", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: [{ msg: "Value error, urls[0] must start with http:// or https://" }] }), { status: 422 })));
    await expect(fetchWebSources(["https://a.se"])).rejects.toThrow(/must start with http/);
  });
});
