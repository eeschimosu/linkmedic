import { useEffect, useId, useRef, useState } from "react";
import type { Hop, Level, Report } from "../../worker/check";
import { SITE_URL } from "../config/site";
import { saveReportImage } from "../lib/report-image";
import CopyButton from "./CopyButton";
import RunItYourself from "./RunItYourself";

type State =
  | { step: "idle" }
  | { step: "checking"; address: string }
  | { step: "done"; report: Report }
  | { step: "error"; message: string };

const EXAMPLES = [
  { label: "a healthy site", url: "github.com" },
  { label: "a wrong certificate", url: "wrong.host.badssl.com" },
  { label: "a page without encryption", url: "http://neverssl.com" },
];

export const LEVEL_WORD: Record<Level, string> = {
  ok: "OK",
  info: "Note",
  warn: "Look",
  fail: "Problem",
};

const LEVEL_TEXT: Record<Level, string> = {
  ok: "text-ok",
  info: "text-ink-2",
  warn: "text-backup",
  fail: "text-freeze",
};

const LEVEL_FILL: Record<Level, string> = {
  ok: "bg-ok",
  info: "bg-edge",
  warn: "bg-backup",
  fail: "bg-freeze",
};

const shareLink = (target: string) => `${SITE_URL}/check/?url=${encodeURIComponent(target)}`;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

function reportAsText(r: Report): string {
  return [
    r.target,
    r.headline,
    "",
    ...r.checks.map((c) => `${LEVEL_WORD[c.level]}: ${c.label}. ${c.detail}`),
    "",
    `Checked ${r.checked_at.replace("T", " ").replace("Z", " UTC")} from ${r.vantage}`,
    shareLink(r.target),
  ].join("\n");
}

export default function SiteCheck() {
  const [address, setAddress] = useState("");
  const [state, setState] = useState<State>({ step: "idle" });
  const pending = useRef<AbortController | null>(null);
  const inputId = useId();

  const check = async (raw: string, remember = true) => {
    const url = raw.trim();
    if (!url) {
      setState({ step: "error", message: "Enter a web address, such as example.com." });
      return;
    }
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setAddress(url);
    setState({ step: "checking", address: url });
    if (remember) history.pushState(null, "", `?url=${encodeURIComponent(url)}`);
    try {
      const res = await fetch(`/api/v1/check?url=${encodeURIComponent(url)}`, {
        signal: request.signal,
      });
      const body = await res.json();
      setState(
        res.ok
          ? { step: "done", report: body as Report }
          : { step: "error", message: String(body.error) },
      );
    } catch {
      if (request.signal.aborted) return;
      setState({
        step: "error",
        message: "This page could not reach LinkMedic. Your own connection may be the problem.",
      });
    }
  };

  useEffect(() => {
    const fromUrl = () => {
      const url = new URLSearchParams(location.search).get("url");
      if (url) void check(url, false);
      else {
        pending.current?.abort();
        setAddress("");
        setState({ step: "idle" });
      }
    };
    fromUrl();
    window.addEventListener("popstate", fromUrl);
    return () => {
      window.removeEventListener("popstate", fromUrl);
      pending.current?.abort();
    };
  }, []);

  const report = state.step === "done" ? state.report : null;

  return (
    <div>
      <form
        action="/check/"
        onSubmit={(ev) => {
          ev.preventDefault();
          void check(address);
        }}
      >
        <label htmlFor={inputId} className="block font-semibold mb-2">
          Address
        </label>
        <div className="flex flex-col sm:flex-row gap-3 max-w-[720px]">
          <input
            id={inputId}
            name="url"
            className="field flex-1 min-w-0"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="example.com"
            value={address}
            aria-invalid={state.step === "error" || undefined}
            aria-describedby={state.step === "error" ? `${inputId}-error` : undefined}
            onChange={(ev) => setAddress(ev.target.value)}
          />
          <button type="submit" className="btn btn-primary min-h-[52px]! sm:w-[8.5rem]">
            {state.step === "checking" ? "Checking…" : "Check"}
          </button>
        </div>
      </form>

      <p className="m-0 mt-3 text-[16px] text-ink-2">
        Try{" "}
        {EXAMPLES.map((ex, i) => (
          <span key={ex.url}>
            {i > 0 && (i === EXAMPLES.length - 1 ? " or " : ", ")}
            <button type="button" className="link-btn" onClick={() => void check(ex.url)}>
              {ex.label}
            </button>
          </span>
        ))}
        .
      </p>

      <div
        aria-live="polite"
        className={`check-result mt-9 ${state.step === "idle" ? "" : "is-asked"}`}
      >
        {state.step === "checking" && (
          <p className="panel m-0 p-6 text-ink-2">
            Checking <span className="font-semibold text-ink break-all">{state.address}</span> from
            Cloudflare's network. This can take up to 25 seconds if the site does not answer.
          </p>
        )}
        {state.step === "error" && (
          <p id={`${inputId}-error`} className="panel m-0 p-6 font-semibold text-freeze">
            {state.message}
          </p>
        )}
        {report && <ReportCard report={report} />}
      </div>

      <div className="mt-14">
        <RunItYourself target={report?.target ?? "https://example.com/"} />
      </div>
    </div>
  );
}

function ReportCard({ report }: { report: Report }) {
  const chain = report.hops.findLast((h) => h.tls?.chain.length)?.tls?.chain ?? [];
  return (
    <article className="panel shadow-panel overflow-hidden" aria-label="Report">
      <header className="px-5 sm:px-7 pt-6 pb-5">
        <h2 className={`m-0 report-title ${LEVEL_TEXT[report.verdict]}`}>{report.headline}</h2>
        <p className="m-0 mt-2 font-semibold break-all">{report.target}</p>
        <p className="m-0 text-[15px] text-ink-2 num">
          {day(report.checked_at)}, {report.checked_at.slice(11, 16)} UTC, from {report.vantage}
        </p>
        {report.verdict !== "fail" && (
          <p className="m-0 mt-4 max-w-[62ch]">
            If it does not open for you, look at your own side first: your line, your router or your
            computer. The command below tests that from where you are.
          </p>
        )}
      </header>

      <Trace report={report} />

      <dl className="m-0 border-t border-line">
        {report.checks.map((c) => (
          <div
            key={c.id}
            className="px-5 sm:px-7 py-3.5 border-b border-line grid grid-cols-[1fr_auto] sm:grid-cols-[9.5rem_5rem_1fr] gap-x-4"
          >
            <dt className="font-semibold">{c.label}</dt>
            <dd className={`m-0 font-semibold ${LEVEL_TEXT[c.level]}`}>{LEVEL_WORD[c.level]}</dd>
            <dd className="m-0 col-span-2 sm:col-span-1 text-ink-2 [overflow-wrap:anywhere]">
              {c.detail}
            </dd>
          </div>
        ))}
      </dl>

      {chain.length > 0 && (
        <section className="px-5 sm:px-7 py-5 border-b border-line">
          <h3 className="m-0 text-[17px] font-semibold">Certificate chain</h3>
          <ol className="list-none m-0 mt-2 p-0">
            {chain.map((c, i) => (
              <li
                key={`${c.subject}-${c.not_after}`}
                className="py-1.5 text-[16px] [overflow-wrap:anywhere]"
                style={{ paddingLeft: `${i * 18}px` }}
              >
                <span className="font-semibold">{c.subject}</span>{" "}
                <span className="text-ink-2 num">
                  until {day(c.not_after)}, issued by {c.issuer}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <footer className="px-5 sm:px-7 py-4 flex flex-wrap gap-3">
        <CopyButton text={shareLink(report.target)} label="Copy link" />
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={() => void saveReportImage(report)}
        >
          Save as image
        </button>
        <CopyButton text={reportAsText(report)} label="Copy as text" />
      </footer>
    </article>
  );
}

const hopLabel = (h: Hop) => {
  const u = new URL(h.url);
  return `${u.protocol === "http:" ? "http://" : ""}${u.host}${u.pathname === "/" ? "" : u.pathname}`;
};

/** Every request on one time axis, on the same paper as the freeze recorder. */
function Trace({ report }: { report: Report }) {
  const rows: { label: string; ms: number; level: Level; note: string }[] = [
    {
      label: "Name lookup",
      ms: report.dns.ms,
      level: report.dns.error ? "fail" : "ok",
      note: `${report.dns.ms} ms`,
    },
    ...report.hops.map((h) => ({
      label: hopLabel(h),
      ms: h.ms,
      level: (h.error || !h.status || h.status >= 500 || h.status === 404
        ? "fail"
        : h.status >= 400
          ? "warn"
          : "ok") as Level,
      note: `${h.status ?? "No answer"} · ${h.ms} ms`,
    })),
  ];
  const total = Math.max(
    1,
    rows.reduce((sum, r) => sum + r.ms, 0),
  );
  let before = 0;
  return (
    <ol
      className="chart-paper list-none m-0 p-0 border-t border-line"
      style={{ "--row": "56px", "--majors": 8 } as React.CSSProperties}
      aria-label="Time taken by each step"
    >
      {rows.map((r, i) => {
        const left = (before / total) * 100;
        before += r.ms;
        return (
          <li key={i} className="relative h-[56px] px-5 sm:px-7">
            <div className="flex justify-between gap-4 pt-2 text-[15px] leading-[22px]">
              <span className="bg-surface px-1 -ml-1 font-semibold truncate">{r.label}</span>
              <span className="bg-surface px-1 -mr-1 num whitespace-nowrap">{r.note}</span>
            </div>
            <div className="relative mt-1.5 h-2">
              <span
                className={`absolute inset-y-0 rounded-[2px] ${LEVEL_FILL[r.level]}`}
                style={{ left: `${left}%`, width: `max(4px, ${(r.ms / total) * 100}%)` }}
              />
            </div>
          </li>
        );
      })}
    </ol>
  );
}
