import { existsSync } from "node:fs";
import express, { type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import multer from "multer";
import { z } from "zod";
import { analyze, defaultOptions, judgementSchema, optionsSchema, siteCardSchema, type EngineData, type SiteCard, type StageTiming } from "../../shared/src/index.ts";
import { config, log } from "./config.ts";
import { ROOT, loadData, readJson } from "./data.ts";
import { LlmError } from "./llm/client.ts";
import { InputError, extractSite } from "./llm/extract.ts";
import { IngestUnavailable, ingestAvailable, ingestSite } from "./input/ingest.ts";
import { WebFetchError, fetchWebSources, parseUrls, type WebPage } from "./input/web.ts";
import { judgeTextRecords } from "./llm/judge.ts";
import { explain } from "./llm/explain.ts";
import { answer } from "./llm/ask.ts";
import { demoExplanation, demoExtraction, isFyrishov } from "./demo/index.ts";
import { fromSample } from "../../shared/src/index.ts";

const caseSchema = z.object({
  siteCard: siteCardSchema,
  options: optionsSchema.optional(),
  judgements: judgementSchema.shape.checks.optional(),
  demo: z.boolean().optional(),
});

function stream(res: Response) {
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  const abort = new AbortController();
  res.on("close", () => { if (!res.writableFinished) abort.abort(); });
  const event = (name: string, data: unknown) => { if (!res.writableEnded) res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`); };
  return { event, signal: abort.signal, progress: (message: string) => event("progress", { message }), end: () => res.end() };
}

const publicMessage = (error: unknown) => (error instanceof LlmError || error instanceof InputError || error instanceof WebFetchError ? error.message : "The server hit an unexpected error.");
const wantsDemo = (req: Request) => config.demo || req.query.demo === "1" || req.body?.demo === true || req.body?.demo === "1";

/** The server always recomputes the engine; it never trusts verdicts sent by the browser. */
function engineFor(data: EngineData, body: z.infer<typeof caseSchema>) {
  const options = body.options ?? defaultOptions(data, body.siteCard.project.permanent_installations_allowed);
  return analyze(body.siteCard as SiteCard, data, options, body.judgements);
}

export function createApp() {
  const data = loadData();
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));
  const limiter = rateLimit({ windowMs: 5 * 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Too many requests. Wait a few minutes." }, skip: wantsDemo });
  const upload = multer({ storage: multer.memoryStorage(), limits: { files: config.maxFiles, fileSize: config.maxFileMb * 1024 * 1024, fields: 8, fieldSize: 20_000 } }).array("files", config.maxFiles);

  app.get("/api/health", async (_req, res) => {
    res.json({ ok: true, dataVersion: data.version, models: config.models, hasKey: config.hasKey(), demo: config.demo, ingest: await ingestAvailable() });
  });
  app.get("/api/data", (_req, res) => { res.json(data); });
  app.get("/api/sample", (_req, res) => { res.json(fromSample(readJson("samples/site_card_fyrishov.json"))); });

  app.post("/api/extract", limiter, (req, res) => {
    upload(req, res, async (uploadError: unknown) => {
      if (uploadError) {
        const code = (uploadError as { code?: string }).code;
        const message = code === "LIMIT_FILE_SIZE" ? `Each file must be under ${config.maxFileMb} MB.`
          : code === "LIMIT_FILE_COUNT" || code === "LIMIT_UNEXPECTED_FILE" ? `At most ${config.maxFiles} files per request.` : "The upload failed.";
        res.status(400).json({ error: message });
        return;
      }
      const sse = stream(res);
      const started = Date.now();
      const files = ((req.files as Express.Multer.File[]) ?? []).map((f) => ({ name: Buffer.from(f.originalname, "latin1").toString("utf8"), data: f.buffer }));
      try {
        if (wantsDemo(req)) {
          const { siteCard, kind } = demoExtraction();
          for (const message of ["Demo data: the Fyrishov fact sheet. No model is called.", "Found 2 halls and 1 floor plan."]) sse.progress(message);
          sse.event("result", { siteCard, timings: [], source: "demo", demoKind: kind, totalMs: Date.now() - started });
          return;
        }
        const lat = Number(req.body.lat), lng = Number(req.body.lng);
        const location = req.body.lat && req.body.lng && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : undefined;
        const text = String(req.body.text ?? "").slice(0, 5000);
        const permanent = ["yes", "no"].includes(req.body.permanent) ? req.body.permanent : "unknown";
        const type = siteCardSchema.shape.project.shape.type.catch("existing_hall").parse(req.body.projectType);
        const project = { type, permanent_installations_allowed: permanent, location, free_text: text || undefined } as const;
        const urls = parseUrls(req.body.urls).slice(0, config.maxUrls);
        let out;
        try {
          // The team's Python plan reader first (it also fetches the website links); the built-in reader when it is not running.
          out = { ...(await ingestSite(files, text, project, sse.progress, sse.signal, urls)), reader: "plan reader" };
        } catch (error) {
          if (!(error instanceof IngestUnavailable)) throw error;
          sse.progress(`${error.message} Using the built-in reader.`);
          let webPages: WebPage[] = [];
          if (urls.length) {
            try {
              sse.progress(`Fetching ${urls.length} website link(s).`);
              const web = await fetchWebSources(urls, sse.signal);
              webPages = web.pages;
              files.push(...web.files);
              for (const w of web.warnings) sse.progress(`Website: ${w}`);
            } catch (webError) {
              if (!(webError instanceof WebFetchError)) throw webError;
              sse.progress(`${webError.message} Website links are skipped.`);
            }
          }
          out = { ...(await extractSite(files, text, project, sse.progress, sse.signal, webPages)), reader: "built-in" };
        }
        sse.event("result", { ...out, source: "llm", totalMs: Date.now() - started });
      } catch (error) {
        if (!(error instanceof LlmError || error instanceof InputError || error instanceof WebFetchError)) log.error({ error: (error as Error).name }, "extract failed");
        sse.event("error", { stage: "extract", message: publicMessage(error) });
      } finally {
        // Uploads live only in memory and are dropped here; nothing is written to disk.
        for (const f of files) f.data = Buffer.alloc(0);
        req.files = undefined;
        sse.end();
      }
    });
  });

  app.post("/api/analyze", limiter, async (req, res) => {
    const parsed = caseSchema.extend({ judge: z.boolean().optional() }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: `Invalid site card: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}` }); return; }
    const body = parsed.data;
    let engine = engineFor(data, { ...body, judgements: undefined });
    let timings: StageTiming[] = [];
    let judgement: "done" | "skipped" | "failed" = "skipped";
    let message: string | undefined;
    if (body.judge && !wantsDemo(req) && config.hasKey()) {
      try {
        const out = await judgeTextRecords(data, engine, body.siteCard.shared_support);
        engine = engineFor(data, { ...body, judgements: out.judgements });
        timings = out.timings;
        judgement = "done";
      } catch (error) {
        judgement = "failed";
        message = publicMessage(error);
      }
    }
    res.json({ engine, judgement, message, timings });
  });

  app.post("/api/explain", limiter, async (req, res) => {
    const parsed = caseSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid site card." }); return; }
    const sse = stream(res);
    const started = Date.now();
    try {
      const site = parsed.data.siteCard as SiteCard;
      const engine = engineFor(data, parsed.data);
      if (wantsDemo(req)) {
        if (!isFyrishov(site)) { sse.event("error", { stage: "explain", message: "Demo data covers only the Fyrishov sample." }); return; }
        const { result, kind } = demoExplanation(data, site, engine);
        sse.event("result", { result, source: "demo", demoKind: kind, timings: [], violations: [], totalMs: Date.now() - started });
        return;
      }
      if (!config.hasKey()) throw new LlmError("No API credential is set on the server. Add it to .env, or use demo data.");
      const out = await explain(data, site, engine, { onDelta: (text) => sse.event("delta", { text }), onProgress: sse.progress, signal: sse.signal });
      sse.event("result", { ...out, totalMs: Date.now() - started });
    } catch (error) {
      if (!(error instanceof LlmError)) log.error({ error: (error as Error).name }, "explain failed");
      sse.event("error", { stage: "explain", message: publicMessage(error) });
    } finally {
      sse.end();
    }
  });

  app.post("/api/ask", limiter, async (req, res) => {
    const parsed = caseSchema.extend({
      messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(4000) })).min(1).max(20),
      explanation: z.unknown().optional(),
    }).safeParse(req.body);
    if (!parsed.success || parsed.data.messages.at(-1)!.role !== "user" || parsed.data.messages[0]!.role !== "user") { res.status(400).json({ error: "Invalid question." }); return; }
    const sse = stream(res);
    try {
      if (wantsDemo(req)) throw new LlmError("Follow-up questions need a live model, so they are off in demo mode. Change values in the site card to see the check run again.");
      const site = parsed.data.siteCard as SiteCard;
      sse.progress("Reading the records.");
      const out = await answer(data, site, engineFor(data, parsed.data), parsed.data.messages, undefined, sse.signal);
      sse.event("delta", { text: out.text });
      for (const patch of out.patches) sse.event("site_patch", patch);
      sse.event("result", out);
    } catch (error) {
      if (!(error instanceof LlmError)) log.error({ error: (error as Error).name }, "ask failed");
      sse.event("error", { stage: "ask", message: publicMessage(error) });
    } finally {
      sse.end();
    }
  });

  app.use("/api", (_req, res) => { res.status(404).json({ error: "Not found." }); });
  const dist = `${ROOT}web/dist`;
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.get("*", (_req, res) => res.sendFile(`${dist}/index.html`));
  }
  return app;
}
