/**
 * What a check means, separate from how it is done. No network and no Node imports, so the browser
 * can judge the example reports with the same rules as the Worker.
 */
import type { Cert } from "./certificate.ts";

export type Level = "ok" | "info" | "warn" | "fail";

export interface Check {
  id: "dns" | "redirects" | "certificate" | "answer" | "hsts";
  label: string;
  level: Level;
  detail: string;
}

export interface Hop {
  url: string;
  status?: number;
  location?: string;
  ms: number;
  hsts: boolean;
  tls?: { trusted: boolean; error?: string; incomplete?: boolean; unread?: string; chain: Cert[] };
  error?: string;
}

export interface Report {
  target: string;
  checked_at: string;
  vantage: string;
  verdict: Level;
  headline: string;
  checks: Check[];
  dns: { host: string; cname?: string; addresses: string[]; ms: number; error?: string };
  hops: Hop[];
}

const WARN_DAYS = 21;

/** Fills in the checks, the verdict and the headline from what was measured. */
export function conclude(report: Report, looping: boolean): Report {
  report.checks = assess(report, looping);
  report.verdict = report.checks.some((c) => c.level === "fail")
    ? "fail"
    : report.checks.some((c) => c.level === "warn")
      ? "warn"
      : "ok";
  report.headline = {
    fail: "The site has a problem. It is not just you.",
    warn: "The site works, with something to look at.",
    ok: "The site works from here.",
    info: "",
  }[report.verdict];
  return report;
}

const sentence = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}.`;
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function assess(r: Report, looping: boolean): Check[] {
  const checks: Check[] = [
    r.dns.error
      ? { id: "dns", label: "Name lookup", level: "fail", detail: sentence(r.dns.error) }
      : {
          id: "dns",
          label: "Name lookup",
          level: "ok",
          detail: `${count(r.dns.addresses.length, "address", "addresses")} in ${r.dns.ms} ms.`,
        },
  ];
  const last = r.hops.at(-1);
  if (!last) return checks;
  checks.push(redirectCheck(r.hops, looping), certificateCheck(r.hops));
  if (looping) return checks;
  checks.push(answerCheck(last));
  if (last.status && last.tls) {
    checks.push(
      last.hsts
        ? {
            id: "hsts",
            label: "HTTPS only",
            level: "ok",
            detail: "Browsers are told to always use HTTPS (HSTS).",
          }
        : {
            id: "hsts",
            label: "HTTPS only",
            level: "info",
            detail: "No HSTS header, so a first visit can still start on plain HTTP.",
          },
    );
  }
  return checks;
}

function redirectCheck(hops: Hop[], looping: boolean): Check {
  const base = { id: "redirects", label: "Redirects" } as const;
  if (looping) {
    return {
      ...base,
      level: "fail",
      detail: `Still redirecting after ${hops.length} requests, so the page never opens.`,
    };
  }
  const n = hops.length - 1;
  if (hops.some((h, i) => i < n && h.tls && hops[i + 1].url.startsWith("http:"))) {
    return { ...base, level: "warn", detail: "Drops from HTTPS to plain HTTP along the way." };
  }
  if (n > 2) {
    return {
      ...base,
      level: "warn",
      detail: `${n} redirects before the page. Each one adds a round trip.`,
    };
  }
  return {
    ...base,
    level: "ok",
    detail: n
      ? `${count(n, "redirect", "redirects")}, ends at ${new URL(hops[n].url).host}.`
      : "None.",
  };
}

function certificateCheck(hops: Hop[]): Check {
  const base = { id: "certificate", label: "Certificate" } as const;
  const last = hops[hops.length - 1];
  for (const { tls } of hops) {
    if (tls && !tls.trusted && tls.error) {
      return { ...base, level: "fail", detail: sentence(tls.error) };
    }
  }
  if (last.status && !last.tls) {
    return {
      ...base,
      level: "warn",
      detail: "The page is served over plain HTTP, without encryption.",
    };
  }
  if (!last.status) {
    return {
      ...base,
      level: "info",
      detail: last.tls?.unread
        ? `Could not be read: ${last.tls.unread}.`
        : "Not judged, because the page did not open.",
    };
  }
  if (hops.some((h) => h.tls?.incomplete)) {
    return {
      ...base,
      level: "warn",
      detail:
        "The server leaves out an intermediate certificate. Browsers often fill the gap; curl, phones and CI jobs may refuse.",
    };
  }
  // Only each site's own certificate: servers often still send an old, expired cross-signature
  // further up the chain, and clients ignore it.
  const own = hops.flatMap((h) => h.tls?.chain.slice(0, 1) ?? []);
  if (own.length === 0) {
    const why = hops.find((h) => h.tls?.unread)?.tls?.unread ?? "it was not sent";
    return { ...base, level: "ok", detail: `Trusted. Expiry date not readable: ${why}.` };
  }
  const first = own.reduce((a, b) => (b.days_left < a.days_left ? b : a));
  const days = count(first.days_left, "day", "days");
  return first.days_left < WARN_DAYS
    ? { ...base, level: "warn", detail: `${first.subject} expires in ${days}.` }
    : {
        ...base,
        level: "ok",
        detail: `Trusted. ${first.subject} expires in ${days}.`,
      };
}

export function answerCheck(hop: Hop): Check {
  const base = { id: "answer", label: "Answer" } as const;
  const status = hop.status ?? 0;
  if (hop.error) return { ...base, level: "fail", detail: sentence(hop.error) };
  // 999 and the like are not server faults: LinkedIn uses it to turn automated checks away.
  if ((status >= 500 && status < 600) || status === 404 || status === 410) {
    return { ...base, level: "fail", detail: `HTTP ${status} after ${hop.ms} ms.` };
  }
  if (status >= 400) {
    return {
      ...base,
      level: "warn",
      detail: `HTTP ${status}. The server is up but refused this request. Some sites block automated checks.`,
    };
  }
  if (hop.ms > 2000) {
    return { ...base, level: "warn", detail: `HTTP ${status}, but slow: ${hop.ms} ms.` };
  }
  return { ...base, level: "ok", detail: `HTTP ${status} in ${hop.ms} ms.` };
}
