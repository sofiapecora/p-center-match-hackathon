import sharp from "sharp";

export type FileKind = "pdf" | "png" | "jpeg" | "webp";
export interface InputFile { name: string; data: Buffer }
export const MAX_IMAGE_EDGE = 1568;

/** Type from the first bytes, never from the file name. */
export function detectKind(data: Buffer): FileKind | null {
  if (data.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (data.length > 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "jpeg";
  if (data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}

/** Long edge at most 1568 px, same aspect ratio. */
export async function prepareImage(data: Buffer): Promise<{ data: Buffer; mediaType: "image/jpeg" }> {
  const out = await sharp(data, { limitInputPixels: 100_000_000 }).rotate()
    .resize({ width: MAX_IMAGE_EDGE, height: MAX_IMAGE_EDGE, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer();
  return { data: out, mediaType: "image/jpeg" };
}
