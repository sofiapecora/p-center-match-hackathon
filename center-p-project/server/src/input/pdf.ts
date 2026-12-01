import { PDFDocument } from "pdf-lib";

export const DIRECT_MAX_PAGES = 20;
export const DIRECT_MAX_BYTES = 20 * 1024 * 1024;
export const CHUNK_PAGES = 15;
const TOP_PAGES = 15;

export interface PdfChunk { data: Buffer; pages: number[] }
export interface PreparedPdf { pageCount: number; direct: boolean; chunks: PdfChunk[]; selected: number[]; pageText: Map<number, string>; likelyPlans: number[] }

export async function readPageTexts(data: Buffer, onPage?: (page: number, total: number) => void): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(data), useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  const texts: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    texts.push(content.items.map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : " ") : "")).join(""));
    page.cleanup();
    onPage?.(i, doc.numPages);
  }
  await task.destroy();
  return texts;
}

const KEYWORDS: [RegExp, number][] = [
  [/takhöjd|fri\s+höjd|rumshöjd|ceiling/gi, 8],
  [/idrottshall|sporthall|golvyta|spelyta|läktare/gi, 4],
  [/\bplan(?:ritning)?\b|ritning|skala|1\s*:\s*(?:50|100|200|400)\b|längdmått|breddmått/gi, 3],
  [/\bbredd\b|\blängd\b|\bhöjd\b|m²|\bm2\b|\bkvm\b|\barea\b|\d+\s*[x×]\s*\d+\s*(?:m\b|meter)/gi, 2],
];

export function scorePage(text: string): number {
  let score = 0;
  for (const [pattern, weight] of KEYWORDS) score += Math.min(4, text.match(pattern)?.length ?? 0) * weight;
  if (text.trim().length < 80) score += 5; // almost no text: probably a drawing or a scan
  return score;
}

/** Page selection without a model: the 15 best-scoring pages plus pages 1 and 2. Identical pages count once. */
export function selectPages(texts: string[]): number[] {
  const seen = new Set<string>();
  const ranked = texts.map((text, i) => ({ page: i + 1, score: scorePage(text), key: text.replace(/\s+/g, " ").trim() }))
    .sort((a, b) => b.score - a.score || a.page - b.page)
    .filter((p) => p.key.length < 80 || (!seen.has(p.key) && !!seen.add(p.key)));
  const chosen = new Set(ranked.slice(0, TOP_PAGES).filter((p) => p.score > 0).map((p) => p.page));
  for (const p of [1, 2]) if (p <= texts.length) chosen.add(p);
  return [...chosen].sort((a, b) => a - b);
}

async function subPdf(source: PDFDocument, pages: number[]): Promise<Buffer> {
  const out = await PDFDocument.create();
  for (const page of await out.copyPages(source, pages.map((p) => p - 1))) out.addPage(page);
  return Buffer.from(await out.save());
}

export async function preparePdf(data: Buffer, onProgress: (message: string) => void = () => {}): Promise<PreparedPdf> {
  const source = await PDFDocument.load(data, { ignoreEncryption: true, updateMetadata: false });
  const pageCount = source.getPageCount();
  const direct = pageCount <= DIRECT_MAX_PAGES && data.length <= DIRECT_MAX_BYTES;
  const texts = await readPageTexts(data, (page, total) => {
    if (!direct && (page === 1 || page % 10 === 0 || page === total)) onProgress(`Reading page ${page} of ${total}`);
  });
  const pageText = new Map(texts.map((t, i) => [i + 1, t]));
  const selected = direct ? texts.map((_, i) => i + 1) : selectPages(texts);
  const likelyPlans = selected.filter((p) => /ritning|plan|skala|längdmått|breddmått|förklaringar/i.test(texts[p - 1]!));
  if (direct) return { pageCount, direct, chunks: [{ data, pages: selected }], selected, pageText, likelyPlans };

  onProgress(`Chose ${selected.length} of ${pageCount} pages. ${likelyPlans.length} look like floor plans.`);
  const queue: number[][] = [];
  for (let i = 0; i < selected.length; i += CHUNK_PAGES) queue.push(selected.slice(i, i + CHUNK_PAGES));
  const chunks: PdfChunk[] = [];
  while (queue.length) {
    const pages = queue.shift()!;
    const bytes = await subPdf(source, pages);
    if (bytes.length > DIRECT_MAX_BYTES && pages.length > 1) {
      const half = Math.ceil(pages.length / 2);
      queue.unshift(pages.slice(0, half), pages.slice(half));
    } else if (bytes.length > DIRECT_MAX_BYTES) onProgress(`Skipped page ${pages[0]}: it is too large to send.`);
    else chunks.push({ data: bytes, pages });
  }
  return { pageCount, direct, chunks, selected, pageText, likelyPlans };
}
