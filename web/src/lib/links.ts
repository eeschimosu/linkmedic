/** Finds the links in pasted text and explains what a report says about each one. */
import { conclude, type Hop, type Level, type Report } from "../../worker/verdict.ts";

export const MAX_LINKS = 10;
const MAX_TEXT = 200_000;

export interface FoundLinks {
  links: string[];
  /** Links such as /about or ../page, which need the address of the page they came from. */
  relative: number;
}

// In order: an HTML link, a Markdown link, a plain address, a bare domain alone on its line.
const LINK =
  /<a\b[^<>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))|\]\(\s*<?((?:[^\s()<>]|\([^\s()<>]*\))+)|(https?:\/\/[^\s<>"'`]+)|^[ \t]*((?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?)[ \t]*\r?$/gim;

export function findLinks(text: string): FoundLinks {
  const links = new Set<string>();
  let relative = 0;
  for (const m of text.slice(0, MAX_TEXT).matchAll(LINK)) {
    const html = m[1] ?? m[2] ?? m[3];
    const raw = (html?.replace(/&amp;/g, "&") ?? m[4] ?? (m[5] && trimEnd(m[5])) ?? "").trim();
    const address = m[6] ? `https://${m[6]}` : raw.startsWith("//") ? `https:${raw}` : raw;
    if (!address || address.startsWith("#")) continue;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(address)) {
      relative += 1;
      continue;
    }
    if (!/^https?:\/\//i.test(address) || !URL.canParse(address)) continue;
    const url = new URL(address);
    url.hash = "";
    url.username = "";
    url.password = "";
    links.add(url.href);
  }
  return { links: [...links], relative };
}

/** Drops the punctuation of the sentence around an address, but keeps brackets that belong to it. */
function trimEnd(address: string): string {
  let end = address;
  for (;;) {
    const last = end.at(-1) ?? "";
    const extraBracket =
      (last === ")" && end.split(")").length > end.split("(").length) ||
      (last === "]" && end.split("]").length > end.split("[").length);
    if (!extraBracket && !".,;:!?*_".includes(last || " ")) return end;
    end = end.slice(0, -1);
  }
}

const isRedirect = (h: Hop) => h.location !== undefined;
const isPermanent = (h: Hop) => h.status === 301 || h.status === 308;
const bareHost = (u: URL) => u.host.replace(/^www\./, "");
const isLoop = (r: Report) => {
  const last = r.hops.at(-1);
  return Boolean(last && isRedirect(last) && !last.error);
};

/** What one redirect changes, in words. */
export function describeMove(hop: Hop): string {
  if (!hop.location) return "";
  const from = new URL(hop.url);
  const to = new URL(hop.location);
  const changes: string[] = [];
  if (from.protocol === "http:" && to.protocol === "https:") changes.push("switches to HTTPS");
  if (from.protocol === "https:" && to.protocol === "http:") changes.push("drops to plain HTTP");
  if (from.host !== to.host) {
    if (bareHost(from) !== bareHost(to)) changes.push(`goes to ${to.host}`);
    else changes.push(to.host.startsWith("www.") ? "adds www" : "removes www");
  }
  if (from.pathname !== to.pathname) {
    if (`${from.pathname}/` === to.pathname) changes.push("adds a slash");
    else if (from.pathname === `${to.pathname}/`) changes.push("removes a slash");
    else changes.push("changes the path");
  } else if (from.search !== to.search) changes.push("changes the part after the ?");
  if (changes.length === 0) changes.push("points back at itself");
  return `${isPermanent(hop) ? "Moved for good" : "Moved for now"}: ${changes.join(", ")}.`;
}

export interface Step {
  url: string;
  code: string;
  ms: number;
  level: Level;
  note: string;
}

/** The request chain, cut off where a loop starts to repeat itself. */
export function steps(report: Report): Step[] {
  if (report.dns.error) {
    return [
      {
        url: report.target,
        code: "DNS",
        ms: report.dns.ms,
        level: "fail",
        note: report.checks.find((c) => c.id === "dns")?.detail ?? "",
      },
    ];
  }
  const answer = report.checks.find((c) => c.id === "answer");
  const seen = new Map<string, number>();
  const out: Step[] = [];
  for (const hop of report.hops) {
    const first = seen.get(hop.url);
    if (first !== undefined && isLoop(report)) {
      out.push({
        url: hop.url,
        code: "Loop",
        ms: hop.ms,
        level: "fail",
        note: `Back at step ${first}. It never reaches a page.`,
      });
      break;
    }
    seen.set(hop.url, out.length + 1);
    const moves = isRedirect(hop) && !hop.error;
    const drops = moves && hop.url.startsWith("https:") && hop.location!.startsWith("http:");
    out.push({
      url: hop.url,
      code: String(hop.status ?? "None"),
      ms: hop.ms,
      level: moves ? (drops ? "warn" : "info") : (answer?.level ?? "ok"),
      note: moves ? describeMove(hop) : (answer?.detail ?? ""),
    });
  }
  return out;
}

export type Outcome = "works" | "moved" | "look" | "broken";

export function outcome(report: Report): Outcome {
  if (report.verdict === "fail") return "broken";
  if (report.verdict === "warn") return "look";
  return report.hops.some(isRedirect) ? "moved" : "works";
}

export interface Advice {
  text: string;
  /** The address to put in place of the old one. */
  replacement?: string;
}

/** What to do with the link. Only permanent redirects are worth writing into a page. */
export function advise(report: Report): Advice {
  if (report.dns.error) {
    return { text: "The name leads nowhere. Remove the link, or find the new address." };
  }
  const last = report.hops.at(-1);
  if (!last) return { text: "Nothing answered. Try again later." };
  if (isLoop(report)) {
    return {
      text: "Only the site's owner can fix this. Two redirect rules usually disagree, for example about www or HTTPS.",
    };
  }
  if (last.status === 404 || last.status === 410) {
    return { text: "The page is gone. Point the link somewhere else or remove it." };
  }
  if (report.verdict === "fail") {
    return {
      text: "The site has a fault right now. Check again later before you remove the link.",
    };
  }
  if (last.status && last.status >= 400) {
    return {
      text: "The server is up but turned this check away. Open the link by hand to be sure.",
    };
  }
  if (last.url.startsWith("http:")) {
    return { text: "The page arrives without encryption. Look for an HTTPS address." };
  }

  const redirects = report.hops.filter(isRedirect);
  if (redirects.length === 0) return { text: "Nothing to change." };
  const settled = redirects.findIndex((h) => !isPermanent(h));
  const skip = settled === -1 ? redirects : redirects.slice(0, settled);
  const replacement = skip.at(-1)?.location;
  if (!replacement) {
    return { text: "Keep the link as it is. The redirect is temporary, so its target can change." };
  }
  const ms = skip.reduce((sum, h) => sum + h.ms, 0);
  return {
    text: `Link straight to the new address. That saves ${skip.length === 1 ? "1 request" : `${skip.length} requests`}, ${ms} ms in this check.`,
    replacement,
  };
}

const EXAMPLE_TIME = "2026-12-24T09:00:00Z";

/** Made up, on domains reserved for examples, but judged by the same rules as a live check. */
function example(target: string, hops: [string, number, number][], dnsError?: string): Report {
  return conclude(
    {
      target,
      checked_at: EXAMPLE_TIME,
      vantage: "example data",
      verdict: "ok",
      headline: "",
      checks: [],
      dns: {
        host: new URL(target).hostname,
        addresses: dnsError ? [] : ["192.0.2.10"],
        ms: 21,
        ...(dnsError && { error: dnsError }),
      },
      hops: hops.map(([url, status, ms], i) => ({
        url,
        status,
        ms,
        hsts: url.startsWith("https:"),
        ...(url.startsWith("https:") && { tls: { trusted: true, chain: [] } }),
        ...(status >= 300 && status < 400 && { location: hops[(i + 1) % hops.length][0] }),
      })),
    },
    (hops.at(-1)?.[1] ?? 200) < 400 && (hops.at(-1)?.[1] ?? 200) >= 300,
  );
}

const LOOP: [string, number, number][] = [
  ["https://example.org/account", 302, 88],
  ["https://www.example.org/account", 301, 74],
];

export const EXAMPLES: Report[] = [
  example("http://example.com/blog", [
    ["http://example.com/blog", 301, 61],
    ["https://example.com/blog", 301, 118],
    ["https://www.example.com/blog", 301, 97],
    ["https://www.example.com/blog/", 200, 142],
  ]),
  example("https://docs.example.com/v1/setup", [
    ["https://docs.example.com/v1/setup", 301, 93],
    ["https://docs.example.com/v2/setup", 404, 81],
  ]),
  example("https://example.org/account", [...LOOP, ...LOOP, ...LOOP, ...LOOP, ...LOOP]),
  example("https://example.net/download", [
    ["https://example.net/download", 301, 104],
    ["http://files.example.net/download", 200, 156],
  ]),
  example("https://www.example.com/sale", [
    ["https://www.example.com/sale", 302, 86],
    ["https://www.example.com/winter-sale", 200, 133],
  ]),
  example("https://partner.example/", [], "this name does not exist"),
  example("https://www.example.com/", [["https://www.example.com/", 200, 112]]),
];

export const OUTCOME_WORD: Record<Outcome, string> = {
  works: "Works",
  moved: "Moved",
  look: "Look",
  broken: "Broken",
};

/** A table for an issue or a pull request. */
export function asMarkdown(reports: Report[]): string {
  const cell = (s: string) => s.replace(/\|/g, "\\|");
  return [
    "| Link | Result | What to do |",
    "|---|---|---|",
    ...reports.map((r) => {
      const { text, replacement } = advise(r);
      return `| ${cell(r.target)} | ${OUTCOME_WORD[outcome(r)]} | ${cell(text)}${replacement ? ` ${cell(replacement)}` : ""} |`;
    }),
  ].join("\n");
}
