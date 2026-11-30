/** Runs the real SDK transport against a local fake of the Messages API: request shape and stream handling. */
import { createServer, type IncomingMessage } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

const requests: { url: string; body: any }[] = [];
let rejectFallback = false;
const read = (req: IncomingMessage) => new Promise<string>((resolve) => { let s = ""; req.on("data", (d) => (s += d)); req.on("end", () => resolve(s)); });

const fake = createServer(async (req, res) => {
  const body = JSON.parse(await read(req));
  requests.push({ url: req.url!, body });
  if (rejectFallback && body.fallbacks) {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "fallbacks: unknown field" } }));
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  const event = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  event("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 7 } } });
  event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  for (const part of ['{"pages":', "[1,2]}"]) event("content_block_delta", { index: 0, delta: { type: "text_delta", text: part } });
  event("content_block_stop", { index: 0 });
  event("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
  event("message_stop", {});
  res.end();
});

let client: typeof import("../src/llm/client.ts");
beforeAll(async () => {
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
  process.env.ANTHROPIC_API_KEY = "sk-fake-for-test";
  process.env.USE_FALLBACKS = "1";
  client = await import("../src/llm/client.ts");
});
afterAll(() => { fake.close(); delete process.env.ANTHROPIC_BASE_URL; delete process.env.ANTHROPIC_API_KEY; delete process.env.USE_FALLBACKS; });

const call = (onText?: (t: string) => void) => client.callStructured(
  { stage: "test", model: "claude-sonnet-5-5", effort: "low", timeoutMs: 10_000, system: [{ type: "text", text: "s", cache_control: { type: "ephemeral" } }], messages: [{ role: "user", content: "q" }], onText },
  z.object({ pages: z.array(z.number()) }),
);

describe("SDK transport", () => {
  it("sends a request current models accept, streams text and reports token use", async () => {
    let streamed = "";
    const out = await call((t) => (streamed += t));
    expect(out.value).toEqual({ pages: [1, 2] });
    expect(streamed).toBe('{"pages":[1,2]}');
    expect(out.timings[0]).toMatchObject({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 7 });
    const body = requests[0]!.body;
    // These would be rejected with a 400 by the default models.
    for (const forbidden of ["temperature", "top_p", "top_k", "tool_choice", "thinking"]) expect(body).not.toHaveProperty(forbidden);
    expect(body.output_config).toMatchObject({ effort: "low", format: { type: "json_schema" } });
    expect(body.output_config.format.schema.additionalProperties).toBe(false);
    expect(body.stream).toBe(true);
    expect(body.fallbacks).toBe("default");
  });
  it("retries without the fallback option when the endpoint rejects it", async () => {
    rejectFallback = true;
    requests.length = 0;
    expect((await call()).value).toEqual({ pages: [1, 2] });
    expect(requests.map((r) => Boolean(r.body.fallbacks))).toEqual([true, false]);
  });
});
