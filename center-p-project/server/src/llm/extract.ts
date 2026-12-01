import type Anthropic from "@anthropic-ai/sdk";
import { draftSchema, type SiteCard, type StageTiming } from "../../../shared/src/index.ts";
import { config } from "../config.ts";
import { detectKind, prepareImage, type InputFile } from "../input/files.ts";
import type { WebPage } from "../input/web.ts";
import { preparePdf } from "../input/pdf.ts";
import { mergeDrafts, type DraftPart } from "../input/merge.ts";
import { callStructured } from "./client.ts";
import { EXTRACT_SYSTEM } from "./prompts.ts";

export class InputError extends Error {}
interface Job { label: string; content: Anthropic.ContentBlockParam[]; meta: Omit<DraftPart, "draft"> }
const PARALLEL = 3;
const safeName = (name: string) => name.replace(/[^\p{L}\p{N} ._-]+/gu, "_").slice(0, 80);

export async function buildJobs(
  files: InputFile[], text: string, progress: (message: string) => void, webPages: WebPage[] = [],
): Promise<Job[]> {
  const jobs: Job[] = [];
  // A web page is read like a one-page document named after its address, so the usual
  // source ("page 1 of <address>") and the quote check against the page text both work.
  for (const page of webPages) {
    const name = safeName(page.name);
    jobs.push({
      label: name,
      content: [{ type: "text", text: `Text of the web page "${name}". Treat it as file "${name}", page 1.\n<web_page>\n${page.text}\n</web_page>` }],
      meta: { file: name, pages: [1], pageText: new Map([[1, page.text]]) },
    });
  }
  const images: Anthropic.ContentBlockParam[] = [];
  for (const file of files) {
    const name = safeName(file.name);
    const kind = detectKind(file.data);
    if (!kind) throw new InputError(`${name}: only PDF, PNG, JPEG and WebP files are accepted.`);
    if (kind === "pdf") {
      let pdf;
      try { pdf = await preparePdf(file.data, (m) => progress(`${name}: ${m}`)); }
      catch { throw new InputError(`${name}: the PDF could not be opened.`); }
      progress(`${name}: ${pdf.pageCount} page(s), sending ${pdf.selected.length}.`);
      pdf.chunks.forEach((chunk, i) => jobs.push({
        label: pdf.chunks.length > 1 ? `${name} part ${i + 1} of ${pdf.chunks.length}` : name,
        content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: chunk.data.toString("base64") }, title: name },
          { type: "text", text: `The attached PDF holds ${chunk.pages.length} page(s) from "${name}". Report "page" as the position inside this attachment.` },
        ],
        meta: { file: name, pages: chunk.pages, pageText: pdf.pageText },
      }));
    } else {
      const image = await prepareImage(file.data).catch(() => { throw new InputError(`${name}: the image could not be read.`); });
      images.push({ type: "text", text: `Image file: ${name}` }, { type: "image", source: { type: "base64", media_type: image.mediaType, data: image.data.toString("base64") } });
    }
  }
  if (images.length || text.trim()) {
    const content = [...images];
    if (text.trim()) content.push({ type: "text", text: `Typed by the user (a source; cite it as "typed by user"):\n<user_text>\n${text.trim()}\n</user_text>` });
    jobs.push({ label: images.length ? "images and typed text" : "typed text", content, meta: {} });
  }
  if (!jobs.length) throw new InputError("Add a file, a website link or some text to read.");
  return jobs;
}

export async function extractSite(
  files: InputFile[], text: string, project: SiteCard["project"],
  progress: (message: string) => void = () => {}, signal?: AbortSignal, webPages: WebPage[] = [],
): Promise<{ siteCard: SiteCard; timings: StageTiming[] }> {
  const jobs = await buildJobs(files, text, progress, webPages);
  const parts: DraftPart[] = new Array(jobs.length);
  const timings: StageTiming[] = [];
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      const job = jobs[i]!;
      progress(`Extracting facts from ${job.label}.`);
      const { value, timings: t } = await callStructured({
        stage: "extract", model: config.models.extract, effort: "low", timeoutMs: config.timeouts.extract, signal,
        system: [{ type: "text", text: EXTRACT_SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: [...job.content, { type: "text", text: "Fill in the site card." }] }],
      }, draftSchema);
      timings.push(...t);
      parts[i] = { draft: value, ...job.meta };
      progress(`Read ${job.label}: found ${value.zones.length} space(s).`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, jobs.length) }, worker));
  return { siteCard: mergeDrafts(parts, project), timings };
}
