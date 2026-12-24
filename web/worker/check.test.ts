import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createConnection, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";
import test, { after } from "node:test";
import { createServer } from "node:tls";
import {
  chainProblem,
  describe,
  isIncomplete,
  parseCertificateMessage,
  readChain,
  type RawSocket,
} from "./certificate.ts";
import {
  answerCheck,
  BadTarget,
  buildBadge,
  checkSite,
  isCloudflareAddress,
  isPublicAddress,
  parseTarget,
  type CheckDeps,
} from "./check.ts";
import { handleBadge, handleCheckApi, resetRateLimiterForTests } from "./index.ts";

const dir = mkdtempSync(join(tmpdir(), "linkmedic-cert-"));
after(() => rmSync(dir, { recursive: true }));
execFileSync(
  "openssl",
  `req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 90 -subj /CN=shop.example.com -addext subjectAltName=DNS:shop.example.com -keyout ${dir}/key.pem -out ${dir}/cert.pem`.split(
    " ",
  ),
  { stdio: "ignore" },
);
const pem = { key: readFileSync(`${dir}/key.pem`), cert: readFileSync(`${dir}/cert.pem`) };

async function withServer<T>(
  options: Record<string, unknown>,
  work: (open: () => RawSocket) => Promise<T>,
): Promise<T> {
  const server = createServer({ ...pem, ...options });
  server.on("tlsClientError", () => {});
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  try {
    return await work(() => {
      const socket = createConnection(port, "127.0.0.1");
      socket.on("error", () => {});
      const { readable, writable } = Duplex.toWeb(socket);
      return { readable, writable, close: () => void socket.destroy() } as RawSocket;
    });
  } finally {
    server.close();
  }
}

test("reads the chain from a real TLS server", async () => {
  const { certs } = await withServer({}, (open) => readChain(open(), "shop.example.com"));
  assert.equal(certs.length, 1);
  const cert = describe(certs[0], new Date());
  assert.equal(cert.subject, "shop.example.com");
  assert.ok(cert.days_left >= 88 && cert.days_left <= 90);
  assert.equal(chainProblem(certs, "shop.example.com", new Date()), "self-signed");
  assert.equal(
    chainProblem(certs, "other.example.com", new Date()),
    "not issued for other.example.com",
  );
  assert.match(chainProblem(certs, "shop.example.com", new Date("2099-01-01"))!, /^expired on 20/);
  assert.equal(isIncomplete(certs), false);
});

test("a TLS 1.3-only server is reported, not mistaken for a broken one", async () => {
  await assert.rejects(
    withServer({ minVersion: "TLSv1.3" }, (open) => readChain(open(), "shop.example.com")),
    /only speaks TLS 1\.3/,
  );
});

test("certificate parser survives truncated and hostile bytes", () => {
  assert.equal(parseCertificateMessage(new Uint8Array([22, 3, 3, 0, 9, 1])), null);
  assert.throws(() => parseCertificateMessage(new TextEncoder().encode("HTTP/1.1 400 Bad")));
  // A certificate length that points past the end of its message.
  assert.throws(() =>
    parseCertificateMessage(
      new Uint8Array([22, 3, 3, 0, 11, 11, 0, 0, 7, 0, 0, 4, 255, 255, 255, 1]),
    ),
  );
});

interface Page {
  status: number;
  headers?: Record<string, string>;
}

function fakeDeps(
  pages: Record<string, Page | ((cookie: string | null) => Page) | Error>,
  dns: Record<string, string[]> = {},
) {
  const requested: string[] = [];
  const deps: CheckDeps = {
    now: () => new Date("2026-12-24T10:00:00Z"),
    vantage: "test",
    readChain: () => Promise.reject(new Error("not reachable")),
    fetch: async (url, init) => {
      const u = new URL(url);
      if (u.hostname === "cloudflare-dns.com") {
        const name = u.searchParams.get("name")!;
        const known = dns[name] ?? (name.endsWith(".example") ? undefined : ["93.184.215.14"]);
        return Response.json({
          Status: known ? 0 : 3,
          Answer:
            u.searchParams.get("type") === "A" ? known?.map((data) => ({ type: 1, data })) : [],
        });
      }
      requested.push(url);
      let page = pages[url];
      if (typeof page === "function") page = page(new Headers(init.headers).get("cookie"));
      if (page instanceof Error) throw page;
      assert.ok(page, `unexpected request to ${url}`);
      return new Response(null, page);
    },
  };
  return { deps, requested };
}

const run = (url: string, deps: CheckDeps) => checkSite(parseTarget(url), deps);
const to = (location: string): Page => ({ status: 302, headers: { location } });

test("follows redirects and reports a healthy site", async () => {
  const { deps } = fakeDeps({
    "http://shop.com/": to("https://shop.com/"),
    "https://shop.com/": { status: 200, headers: { "strict-transport-security": "max-age=1" } },
  });
  const r = await run("http://shop.com", deps);
  assert.equal(r.verdict, "ok");
  assert.equal(r.hops.length, 2);
  assert.deepEqual(
    r.checks.map((c) => c.id),
    ["dns", "redirects", "certificate", "answer", "hsts"],
  );
});

test("only the address decides whether a site sits behind Cloudflare", async () => {
  // In production every fetched response carries "server: cloudflare".
  const page: Page = { status: 200, headers: { server: "cloudflare" } };
  const asked: string[] = [];
  const { deps } = fakeDeps(
    { "https://own.com/": page, "https://proxied.com/": page },
    { "own.com": ["140.82.121.4"], "proxied.com": ["104.16.132.229"] },
  );
  deps.readChain = (host) => {
    asked.push(host);
    return Promise.reject(new Error("not reachable"));
  };
  await run("own.com", deps);
  const proxied = await run("proxied.com", deps);
  assert.deepEqual(asked, ["own.com"]);
  assert.equal(proxied.hops[0].tls?.unread, "the site sits behind Cloudflare");

  for (const ip of ["104.16.0.0", "104.27.255.255", "172.71.255.255", "2606:4700::6810:84e5"]) {
    assert.equal(isCloudflareAddress(ip), true, ip);
  }
  for (const ip of ["104.15.255.255", "104.28.0.0", "172.72.0.0", "2606:50c0::1"]) {
    assert.equal(isCloudflareAddress(ip), false, ip);
  }
});

test("never follows a redirect into a private network", async () => {
  for (const target of [
    "http://169.254.169.254/latest/meta-data",
    "http://localhost/",
    "http://[::1]/",
    "https://shop.com:8443/",
    "http://0x7f.1/",
    "http://2130706433/",
    "file:///etc/passwd",
    "https://internal-name.net/",
  ]) {
    const { deps, requested } = fakeDeps(
      { "https://shop.com/": to(target) },
      { "internal-name.net": ["10.0.0.5"] },
    );
    const r = await run("shop.com", deps);
    assert.equal(r.verdict, "fail", target);
    assert.deepEqual(requested, ["https://shop.com/"], target);
  }
});

test("a name with one private address among public ones is refused", async () => {
  const { deps, requested } = fakeDeps({}, { "mixed.com": ["93.184.215.14", "192.168.0.10"] });
  const r = await run("mixed.com", deps);
  assert.equal(r.verdict, "fail");
  assert.deepEqual(requested, []);
});

test("redirect loops stop, cookie walls do not count as loops", async () => {
  const loop = fakeDeps({ "https://shop.com/": to("https://shop.com/") });
  assert.equal((await run("shop.com", loop.deps)).verdict, "fail");
  assert.equal(loop.requested.length, 10);

  const wall = fakeDeps({
    "https://shop.com/": (cookie) =>
      cookie === "seen=1"
        ? { status: 200 }
        : { status: 302, headers: { location: "/", "set-cookie": "seen=1; Path=/" } },
  });
  assert.equal((await run("shop.com", wall.deps)).verdict, "ok");
});

test("a failed connection, a missing name and a downgrade are told apart", async () => {
  const dead = fakeDeps({ "https://shop.com/": new Error("boom") });
  const r = await run("shop.com", dead.deps);
  assert.equal(r.checks.find((c) => c.id === "answer")?.level, "fail");
  assert.equal(r.checks.find((c) => c.id === "certificate")?.level, "info");

  const gone = await run("nothing.example", fakeDeps({}).deps);
  assert.match(gone.checks[0].detail, /does not exist/);

  const { deps } = fakeDeps({
    "https://shop.com/": to("http://shop.com/"),
    "http://shop.com/": { status: 200 },
  });
  const down = await run("shop.com", deps);
  assert.equal(down.checks.find((c) => c.id === "redirects")?.level, "warn");
});

test("status levels match the command-line tool", () => {
  for (const [status, level] of [
    [200, "ok"],
    [403, "warn"],
    [404, "fail"],
    [410, "fail"],
    [429, "warn"],
    [503, "fail"],
    [999, "warn"],
  ] as const) {
    assert.equal(answerCheck({ url: "", ms: 1, hsts: false, status }).level, level);
  }
});

test("refuses addresses that are not public websites", () => {
  for (const bad of [
    "",
    "router",
    "127.0.0.1",
    "http://[::1]",
    "nas.local",
    "a.com:22",
    "ftp://a.com",
  ]) {
    assert.throws(() => parseTarget(bad), BadTarget, bad);
  }
  assert.equal(parseTarget("https://me:pw@a.com/x#y").href, "https://a.com/x");
  for (const ip of [
    "10.1.2.3",
    "100.64.0.1",
    "172.20.0.1",
    "192.168.1.1",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:10.0.0.1",
    "2002:0a00:0001::1",
    "nonsense",
  ]) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ["1.1.1.1", "172.32.0.1", "2606:4700::1111"]) {
    assert.equal(isPublicAddress(ip), true, ip);
  }
});

test("GET /api/v1/check limits each visitor and explains bad input", async () => {
  resetRateLimiterForTests();
  const { deps } = fakeDeps({ "https://shop.com/": { status: 200 } });
  const ask = (query: string) =>
    handleCheckApi(
      new Request(`https://linkmedic.iglustar.io/api/v1/check${query}`, {
        headers: { "CF-Connecting-IP": "198.51.100.77" },
      }),
      undefined,
      deps,
    );
  assert.equal((await ask("")).status, 400);
  assert.equal((await ask("?url=http://10.0.0.1")).status, 400);
  for (let i = 0; i < 20; i++) assert.equal((await ask("?url=shop.com")).status, 200);
  const limited = await ask("?url=shop.com");
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
});

test("badge is safe SVG even for hostile input", async () => {
  resetRateLimiterForTests();
  assert.doesNotMatch(buildBadge(`"><script>x</script>`, "ok", "works"), /<script/);
  const res = await handleBadge(
    new Request("https://linkmedic.iglustar.io/api/v1/badge.svg?url=<script>"),
  );
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-security-policy")!, /default-src 'none'/);
  assert.doesNotMatch(await res.text(), /<script/);
});
