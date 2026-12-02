import { unzipSync } from "fflate";
import { ServiceError } from "../lib/errors";
import { parseFitRecords, buildFitDetails } from "./fit";
import { parseGpx } from "./gpx";

export type ActivityFileFormat = "fit" | "gpx";
const MAX_BYTES = 32 * 1024 * 1024;
export function detectActivityFormat(
  bytes: Uint8Array<ArrayBuffer>,
): ActivityFileFormat {
  const prefix = new TextDecoder()
    .decode(bytes.subarray(0, 256))
    .replace(/^\uFEFF/, "")
    .trimStart();
  return prefix.startsWith("<") ||
    (bytes[0] === 0xff && bytes[1] === 0xfe) ||
    (bytes[0] === 0xfe && bytes[1] === 0xff)
    ? "gpx"
    : "fit";
}
export function extractActivityFile(
  input: Uint8Array<ArrayBuffer>,
  maxBytes = MAX_BYTES,
): { bytes: Uint8Array<ArrayBuffer>; format: ActivityFileFormat } {
  const limit = Math.min(Math.max(maxBytes || MAX_BYTES, 1), MAX_BYTES);
  if (input.length > limit) throw new ServiceError("FIT_TOO_LARGE", 413);
  if (input[0] !== 0x50 || input[1] !== 0x4b)
    return { bytes: input, format: detectActivityFormat(input) };
  // Inspect names first, then decompress only the preferred file (FIT before GPX).
  const names: string[] = [];
  unzipSync(input, {
    filter: (f) => {
      if (/\.(fit|gpx)$/i.test(f.name)) names.push(f.name);
      return false;
    },
  });
  const selected =
    names.find((n) => /\.fit$/i.test(n)) ??
    names.find((n) => /\.gpx$/i.test(n));
  if (!selected) throw new ServiceError("ACTIVITY_FORMAT_UNSUPPORTED", 422);
  const format = /\.gpx$/i.test(selected) ? "gpx" : "fit";
  let found = false;
  const files = unzipSync(input, {
    filter: (f) => {
      if (f.name !== selected || found) return false;
      found = true;
      if (f.originalSize > limit || f.originalSize / Math.max(1, f.size) > 200)
        throw new ServiceError("FIT_ARCHIVE_LIMIT", 413);
      return true;
    },
  });
  const bytes = Object.values(files)[0];
  if (!bytes || bytes.length > limit)
    throw new ServiceError("FIT_ARCHIVE_LIMIT", 413);
  return { bytes: new Uint8Array(bytes), format };
}
export async function parseActivityRecords(bytes: Uint8Array<ArrayBuffer>) {
  return detectActivityFormat(bytes) === "gpx"
    ? parseGpx(bytes)
    : parseFitRecords(bytes);
}
export async function parseActivityFile(
  bytes: Uint8Array<ArrayBuffer>,
  maxPoints = 2000,
) {
  return buildFitDetails(await parseActivityRecords(bytes), maxPoints);
}
