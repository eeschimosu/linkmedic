export type ByteRange = { start: number; end: number };

/**
 * Reads a single `bytes=` range. Returns null when the header should be ignored (malformed,
 * another unit, or several ranges), which RFC 9110 allows a server to answer with the full file.
 */
export function parseRange(header: string, size: number): ByteRange | "unsatisfiable" | null {
  const match = /^bytes=[ \t]*(\d*)-(\d*)[ \t]*$/i.exec(header);
  if (!match) return null;
  const [, first, last] = match;
  if (first === "" && last === "") return null;

  if (first === "") {
    const length = Math.min(Number(last), size);
    return length === 0 ? "unsatisfiable" : { start: size - length, end: size - 1 };
  }

  const start = Number(first);
  if (last !== "" && Number(last) < start) return null;
  if (start >= size) return "unsatisfiable";
  return { start, end: last === "" ? size - 1 : Math.min(Number(last), size - 1) };
}

/** A stale or weak validator must get the whole file, or the player would join two versions. */
function ifRangeAllows(request: Request, asset: Response): boolean {
  const validator = request.headers.get("If-Range");
  if (validator === null) return true;
  return validator.startsWith('"') && validator === asset.headers.get("ETag");
}

/**
 * Workers static assets ignore `Range` and always send the whole file with a 200. Safari and iOS
 * refuse to play video from a server that does that, so the range is cut here.
 */
export async function serveVideo(
  request: Request,
  assets: { fetch: (request: Request) => Promise<Response> },
): Promise<Response> {
  const forwarded = new Headers(request.headers);
  forwarded.delete("Range");
  forwarded.delete("If-Range");
  const asset = await assets.fetch(new Request(request, { headers: forwarded }));
  if (asset.status !== 200) return asset;

  const headers = new Headers(asset.headers);
  headers.set("Accept-Ranges", "bytes");

  const rangeHeader = request.headers.get("Range");
  if (request.method !== "GET" || rangeHeader === null || !ifRangeAllows(request, asset)) {
    return new Response(asset.body, { status: 200, headers });
  }

  // Static assets are capped at 25 MiB, so holding one in memory is safe.
  const file = await asset.arrayBuffer();
  const range = parseRange(rangeHeader, file.byteLength);
  if (range === null) {
    headers.set("Content-Length", String(file.byteLength));
    return new Response(file, { status: 200, headers });
  }
  if (range === "unsatisfiable") {
    headers.delete("Content-Type");
    headers.set("Cache-Control", "no-store");
    headers.set("Content-Range", `bytes */${file.byteLength}`);
    headers.set("Content-Length", "0");
    return new Response(null, { status: 416, headers });
  }

  headers.set("Content-Range", `bytes ${range.start}-${range.end}/${file.byteLength}`);
  headers.set("Content-Length", String(range.end - range.start + 1));
  return new Response(file.slice(range.start, range.end + 1), { status: 206, headers });
}
