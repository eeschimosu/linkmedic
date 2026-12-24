import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { handleRequest } from "./index.ts";

const VIDEO_URL = "https://linkmedic.iglustar.io/samples/demo.mp4";
const ETAG = '"demo-v1"';
const video = new Uint8Array(
  await readFile(new URL("../public/samples/demo.mp4", import.meta.url)),
);
const size = video.byteLength;

/** Behaves like Workers static assets: `Range` is ignored and the whole file comes back. */
const env = {
  ASSETS: {
    fetch: async (request: Request): Promise<Response> => {
      if (new URL(request.url).pathname !== "/samples/demo.mp4") {
        return new Response("missing", { status: 404, headers: { "Content-Type": "text/html" } });
      }
      const headers = {
        "Content-Type": "video/mp4",
        "Content-Length": String(size),
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
        ETag: ETAG,
      };
      if (request.headers.get("If-None-Match") === ETAG) {
        return new Response(null, { status: 304, headers: { ETag: ETAG } });
      }
      return new Response(request.method === "HEAD" ? null : video, { headers });
    },
  },
};

const get = (headers: Record<string, string> = {}, method = "GET", url = VIDEO_URL) =>
  handleRequest(new Request(url, { method, headers }), env);

test("Range: bytes=0-1023 on an MP4 returns 206 with the first 1024 bytes", async () => {
  const res = await get({ Range: "bytes=0-1023" });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("accept-ranges"), "bytes");
  assert.equal(res.headers.get("content-range"), `bytes 0-1023/${size}`);
  assert.equal(res.headers.get("content-length"), "1024");
  assert.equal(res.headers.get("content-type"), "video/mp4");
  assert.equal(res.headers.get("etag"), ETAG);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), video.slice(0, 1024));
});

test("Safari's probe, open-ended, suffix and overlong ranges return the exact bytes", async () => {
  for (const [range, start, end] of [
    ["bytes=0-1", 0, 1],
    ["bytes=0-", 0, size - 1],
    [`bytes=${size - 10}-`, size - 10, size - 1],
    ["bytes=-500", size - 500, size - 1],
    [`bytes=-${size + 5}`, 0, size - 1],
    [`bytes=1000-${size + 999}`, 1000, size - 1],
  ] as const) {
    const res = await get({ Range: range });
    assert.equal(res.status, 206, range);
    assert.equal(res.headers.get("content-range"), `bytes ${start}-${end}/${size}`, range);
    assert.equal(res.headers.get("content-length"), String(end - start + 1), range);
    const body = Buffer.from(await res.arrayBuffer());
    assert.ok(body.equals(video.subarray(start, end + 1)), range);
  }
});

test("A range past the end of the file returns 416 with the real size", async () => {
  for (const range of [`bytes=${size}-`, "bytes=-0"]) {
    const res = await get({ Range: range });
    assert.equal(res.status, 416, range);
    assert.equal(res.headers.get("content-range"), `bytes */${size}`, range);
    assert.equal((await res.arrayBuffer()).byteLength, 0, range);
  }
});

test("No range, or one that cannot be honoured, returns the whole file and advertises ranges", async () => {
  const cases: Record<string, string>[] = [
    {},
    { Range: "bytes=5-2" },
    { Range: "bytes=-" },
    { Range: "items=0-5" },
    { Range: "bytes=0-1,5-6" },
  ];
  for (const headers of cases) {
    const res = await get(headers);
    assert.equal(res.status, 200, headers.Range);
    assert.equal(res.headers.get("accept-ranges"), "bytes");
    assert.equal(res.headers.get("content-range"), null);
    assert.equal(res.headers.get("content-length"), String(size));
    assert.equal((await res.arrayBuffer()).byteLength, size);
  }
});

test("If-Range serves a part only while the file is unchanged", async () => {
  const same = await get({ Range: "bytes=0-1", "If-Range": ETAG });
  assert.equal(same.status, 206);
  for (const validator of ['"demo-v0"', `W/${ETAG}`, "Thu, 24 Dec 2026 00:00:00 GMT"]) {
    const res = await get({ Range: "bytes=0-1", "If-Range": validator });
    assert.equal(res.status, 200, validator);
  }
});

test("HEAD, 304 and missing videos pass through", async () => {
  const head = await get({ Range: "bytes=0-1023" }, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("accept-ranges"), "bytes");
  assert.equal(head.headers.get("content-length"), String(size));

  assert.equal((await get({ "If-None-Match": ETAG })).status, 304);

  const missing = await get(
    { Range: "bytes=0-1023" },
    "GET",
    "https://linkmedic.iglustar.io/samples/none.mp4",
  );
  assert.equal(missing.status, 404);
});

test("wrangler.jsonc sends MP4 requests through the Worker", async () => {
  const config = await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  const workerFirst = /"run_worker_first":\s*\[([^\]]*)\]/.exec(config)?.[1] ?? "";
  assert.ok(workerFirst.includes('"/*.mp4"'));
});
