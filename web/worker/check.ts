/** Checks a public website from Cloudflare's network. Same report shape as `linkmedicd check --json`. */
import {
  chainProblem,
  ChainUnreadable,
  describe,
  isIncomplete,
  type ReadChain,
} from "./certificate.ts";
import { conclude, type Hop, type Level, type Report } from "./verdict.ts";

export * from "./verdict.ts";

export interface CheckDeps {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  readChain: (host: string, address: string) => Promise<ReadChain>;
  now: () => Date;
  vantage: string;
}

export class BadTarget extends Error {}

const MAX_HOPS = 10;
const HOP_TIMEOUT_MS = 8000;
const CHAIN_TIMEOUT_MS = 8000;
const TOTAL_TIMEOUT_MS = 25_000;
const MAX_URL_LENGTH = 2000;
const USER_AGENT = "LinkMedic-Check/0.3 (+https://linkmedic.iglustar.io/check/)";

export function parseTarget(raw: string): URL {
  const text = raw.trim();
  if (!text) throw new BadTarget("Enter a web address, such as example.com.");
  if (text.length > MAX_URL_LENGTH) throw new BadTarget("That address is too long.");
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new BadTarget("That does not look like a web address. Try example.com.");
  }
  const reason = refusal(url);
  if (reason) throw new BadTarget(reason);
  url.username = "";
  url.password = "";
  url.hash = "";
  return url;
}

/** Applied to the address typed in and again to every redirect. */
export function refusal(url: URL): string | null {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "Only http and https addresses can be checked.";
  }
  if (url.port !== "") return "Only the standard web ports can be checked from here.";
  const host = url.hostname.replace(/\.$/, "");
  if (host.startsWith("[") || /^[\d.]+$/.test(host)) {
    return "Enter a site name rather than an IP address.";
  }
  if (
    !host.includes(".") ||
    /\.(localhost|local|internal|lan|home|corp|test|arpa|onion)$/i.test(host)
  ) {
    return "That name only exists on a private network, so it cannot be checked from here.";
  }
  return null;
}

// https://www.cloudflare.com/ips/. Workers cannot open sockets to these, and the "server" header is
// no help: Cloudflare sets it on every response a Worker fetches.
const CLOUDFLARE_V4 = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
];
const CLOUDFLARE_V6 =
  /^(2400:cb00|2606:4700|2803:f800|2405:b500|2405:8100|2a06:98c[0-7]|2c0f:f248):/i;

const toInt = (ip: string) => ip.split(".").reduce((n, part) => n * 256 + Number(part), 0);

export function isCloudflareAddress(address: string): boolean {
  if (address.includes(":")) return CLOUDFLARE_V6.test(address);
  const ip = toInt(address);
  return CLOUDFLARE_V4.some((range) => {
    const [base, bits] = range.split("/");
    const start = toInt(base);
    return ip >= start && ip < start + 2 ** (32 - Number(bits));
  });
}

export function isPublicAddress(address: string): boolean {
  if (address.includes(":")) {
    // Global unicast only, without documentation, 6to4 and Teredo ranges that can embed private IPv4.
    const a = address.toLowerCase();
    return /^[23]/.test(a) && !/^(2001:0?db8|2002|2001:0{0,4}:|3fff)/.test(a);
  }
  const p = address.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = p;
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

interface DnsAnswer {
  Status: number;
  Answer?: { type: number; data: string }[];
}

async function resolve(host: string, deps: CheckDeps): Promise<Report["dns"]> {
  const start = Date.now();
  const result: Report["dns"] = { host, addresses: [], ms: 0 };
  try {
    const answers = await Promise.all(
      ["A", "AAAA"].map(async (type) => {
        const res = await deps.fetch(
          `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`,
          {
            headers: { Accept: "application/dns-json" },
            signal: AbortSignal.timeout(HOP_TIMEOUT_MS),
          },
        );
        if (!res.ok) throw new Error(`resolver answered ${res.status}`);
        return (await res.json()) as DnsAnswer;
      }),
    );
    result.ms = Date.now() - start;
    const records = answers.flatMap((a) => a.Answer ?? []);
    result.addresses = records.filter((r) => r.type === 1 || r.type === 28).map((r) => r.data);
    const cname = records.findLast((r) => r.type === 5)?.data.replace(/\.$/, "");
    if (cname) result.cname = cname;
    if (answers.some((a) => a.Status === 3)) result.error = "this name does not exist";
    else if (result.addresses.length === 0) {
      result.error = answers.some((a) => a.Status === 2)
        ? "the name servers for this domain fail"
        : "this name has no address";
    } else if (!result.addresses.every(isPublicAddress)) {
      result.addresses = [];
      result.error = "this name points to a private network";
    }
  } catch {
    result.ms = Date.now() - start;
    result.error = "the lookup did not finish";
  }
  return result;
}

const CLOUDFLARE_ERRORS: Record<number, string> = {
  521: "the server refused the connection",
  522: "no connection before the time limit",
  523: "the server cannot be reached",
  524: "the server connected but sent nothing back",
  525: "the secure connection could not be set up",
  526: "the certificate is not trusted",
  530: "the server cannot be reached",
};

type Jar = Map<string, Map<string, string>>;

function storeCookies(jar: Jar, host: string, res: Response): void {
  const mine = jar.get(host) ?? new Map<string, string>();
  for (const line of res.headers.getSetCookie()) {
    const pair = line.split(";", 1)[0];
    const i = pair.indexOf("=");
    if (i > 0 && mine.size < 30) mine.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
  jar.set(host, mine);
}

async function visit(
  url: URL,
  jar: Jar,
  deadline: AbortSignal,
  deps: CheckDeps,
): Promise<{ hop: Hop; next: URL | null }> {
  const hop: Hop = { url: url.href, ms: 0, hsts: false };
  const secure = url.protocol === "https:";
  const start = Date.now();
  let res: Response;
  try {
    const headers: Record<string, string> = {
      "User-Agent": USER_AGENT,
      Accept: "text/html,*/*;q=0.8",
    };
    const cookies = [...(jar.get(url.hostname) ?? [])].map(([k, v]) => `${k}=${v}`).join("; ");
    if (cookies) headers.Cookie = cookies;
    res = await deps.fetch(url.href, {
      redirect: "manual",
      headers,
      signal: AbortSignal.any([deadline, AbortSignal.timeout(HOP_TIMEOUT_MS)]),
    });
  } catch (err) {
    hop.ms = Date.now() - start;
    const name = err instanceof Error ? err.name : "";
    hop.error =
      name === "TimeoutError" || name === "AbortError"
        ? "no answer before the time limit"
        : "the connection failed";
    if (secure) hop.tls = { trusted: false, chain: [] };
    return { hop, next: null };
  }
  hop.ms = Date.now() - start;
  await res.body?.cancel().catch(() => {});
  storeCookies(jar, url.hostname, res);

  if (res.status in CLOUDFLARE_ERRORS) {
    hop.error = CLOUDFLARE_ERRORS[res.status];
    if (secure) hop.tls = { trusted: false, chain: [] };
    return { hop, next: null };
  }
  hop.status = res.status;
  hop.hsts = secure && res.headers.has("strict-transport-security");
  if (secure) hop.tls = { trusted: true, chain: [] };

  const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
  if (!location) return { hop, next: null };
  try {
    const next = new URL(location, url);
    next.hash = "";
    hop.location = next.href;
    const reason = refusal(next);
    if (reason) {
      hop.error = `it redirects to ${next.host || next.protocol}, which cannot be checked from here`;
      return { hop, next: null };
    }
    return { hop, next };
  } catch {
    hop.error = "it redirects to an address that makes no sense";
    return { hop, next: null };
  }
}

async function inspectCertificate(
  hop: Hop,
  address: string | undefined,
  deps: CheckDeps,
): Promise<void> {
  if (!hop.tls) return;
  if (!address || isCloudflareAddress(address)) {
    hop.tls.unread = address ? "the site sits behind Cloudflare" : "no address to read from";
    return;
  }
  const host = new URL(hop.url).hostname;
  try {
    const { certs } = await withTimeout(deps.readChain(host, address), CHAIN_TIMEOUT_MS);
    const now = deps.now();
    hop.tls.chain = certs.map((c) => describe(c, now));
    if (!hop.tls.trusted) {
      const problem = chainProblem(certs, host, now);
      if (problem) hop.tls.error = problem;
      else if (isIncomplete(certs)) {
        hop.tls.error = "the server leaves out an intermediate certificate";
      }
    } else if (isIncomplete(certs)) {
      hop.tls.incomplete = true;
    }
  } catch (err) {
    hop.tls.unread =
      err instanceof ChainUnreadable ? err.message : "the server cannot be reached directly";
  }
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ChainUnreadable("the server took too long")), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

export async function checkSite(target: URL, deps: CheckDeps): Promise<Report> {
  const deadline = AbortSignal.timeout(TOTAL_TIMEOUT_MS);
  const report: Report = {
    target: target.href,
    checked_at: `${deps.now().toISOString().slice(0, 19)}Z`,
    vantage: deps.vantage,
    verdict: "ok",
    headline: "",
    checks: [],
    dns: await resolve(target.hostname, deps),
    hops: [],
  };

  let looping = false;
  if (!report.dns.error) {
    const jar: Jar = new Map();
    const addresses = new Map([[target.hostname, report.dns.addresses]]);
    const inspected = new Map<string, Promise<void>>();
    let current: URL | null = target;
    while (current) {
      if (report.hops.length === MAX_HOPS) {
        looping = true;
        break;
      }
      const url: URL = current;
      if (!addresses.has(url.hostname)) {
        const dns = await resolve(url.hostname, deps);
        if (dns.error) {
          report.hops.push({
            url: url.href,
            ms: dns.ms,
            hsts: false,
            error: `${url.hostname}: ${dns.error}`,
          });
          break;
        }
        addresses.set(url.hostname, dns.addresses);
      }
      const { hop, next } = await visit(url, jar, deadline, deps);
      report.hops.push(hop);
      if (hop.tls && !inspected.has(url.hostname)) {
        const list = addresses.get(url.hostname) ?? [];
        const address = list.find((a) => !a.includes(":")) ?? list[0];
        inspected.set(url.hostname, inspectCertificate(hop, address, deps));
      }
      current = next;
    }
    await Promise.all(inspected.values());
  }

  return conclude(report, looping);
}

const escapeXml = (s: string) =>
  s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\p{Cc}/gu, "");

const BADGE_COLORS: Record<Level, string> = {
  ok: "#047857",
  info: "#445164",
  warn: "#a14a00",
  fail: "#c81e1e",
};

export function buildBadge(host: string, level: Level, text: string): string {
  const label = host.length > 40 ? `${host.slice(0, 39)}…` : host;
  const left = Math.round(label.length * 6.6 + 14);
  const right = Math.round(text.length * 6.6 + 14);
  const width = left + right;
  const title = escapeXml(`${label}: ${text}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="${title}"><title>${title}</title><clipPath id="r"><rect width="${width}" height="20" rx="3"/></clipPath><g clip-path="url(#r)"><rect width="${left}" height="20" fill="#0d1520"/><rect x="${left}" width="${right}" height="20" fill="${BADGE_COLORS[level]}"/></g><g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle"><text x="${left / 2}" y="14" textLength="${left - 12}" lengthAdjust="spacingAndGlyphs">${escapeXml(label)}</text><text x="${left + right / 2}" y="14" textLength="${right - 12}" lengthAdjust="spacingAndGlyphs">${escapeXml(text)}</text></g></svg>`;
}

export const BADGE_TEXT: Record<Level, string> = {
  ok: "works",
  info: "unknown",
  warn: "needs a look",
  fail: "problem",
};
