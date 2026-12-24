import { useEffect, useId, useRef, useState } from "react";
import type { Level, Report } from "../../worker/verdict";
import { COPY } from "../content";
import {
  advise,
  asMarkdown,
  EXAMPLES,
  findLinks,
  MAX_LINKS,
  outcome,
  OUTCOME_WORD,
  steps,
  type Outcome,
} from "../lib/links";
import CopyButton from "./CopyButton";

const copy = COPY.links;
const AT_ONCE = 3;

type Row =
  | { url: string; state: "waiting" }
  | { url: string; state: "done"; report: Report }
  | { url: string; state: "failed"; message: string };

const EXAMPLE_ROWS: Row[] = EXAMPLES.map((report) => ({
  url: report.target,
  state: "done",
  report,
}));

const OUTCOME_TEXT: Record<Outcome, string> = {
  works: "text-ok",
  moved: "text-ink-2",
  look: "text-backup",
  broken: "text-freeze",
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

const shorten = (url: string) => url.replace(/^https:\/\//, "").replace(/^([^/]+)\/$/, "$1");

export default function LinkInspector() {
  const [mode, setMode] = useState<"example" | "own">("example");
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [ownRows, setOwnRows] = useState<Row[]>([]);
  const [picked, setPicked] = useState(0);
  const run = useRef<AbortController | null>(null);
  const textId = useId();
  useEffect(() => () => run.current?.abort(), []);

  const rows = mode === "example" ? EXAMPLE_ROWS : ownRows;
  const reports = rows.flatMap((r) => (r.state === "done" ? [r.report] : []));
  const waiting = rows.filter((r) => r.state === "waiting").length;
  const broken = reports.filter((r) => outcome(r) === "broken").length;

  const checkAll = async () => {
    run.current?.abort();
    const { links, relative } = findLinks(text);
    const batch = links.slice(0, MAX_LINKS);
    setPicked(0);
    setOwnRows(batch.map((url) => ({ url, state: "waiting" })));
    setNote(
      [
        links.length === 0 && "No web address found in this text.",
        links.length > MAX_LINKS && `Checking the first ${MAX_LINKS} of ${links.length} links.`,
        relative > 0 &&
          `Left out ${relative} without a site name, such as /about. Add the site in front to check ${relative === 1 ? "it" : "them"}.`,
      ]
        .filter(Boolean)
        .join(" "),
    );
    if (batch.length === 0) return;

    const request = new AbortController();
    run.current = request;
    const settle = (row: Row) => {
      if (!request.signal.aborted) {
        setOwnRows((all) => all.map((r) => (r.url === row.url ? row : r)));
      }
    };
    let limited = false;
    const queue = [...batch];
    const worker = async () => {
      for (let url = queue.shift(); url && !request.signal.aborted; url = queue.shift()) {
        if (limited) {
          settle({ url, state: "failed", message: "Not checked. Try again in a minute." });
          continue;
        }
        try {
          const res = await fetch(`/api/v1/check?url=${encodeURIComponent(url)}`, {
            signal: request.signal,
          });
          limited ||= res.status === 429;
          const body = await res.json();
          settle(
            res.ok
              ? { url, state: "done", report: body as Report }
              : { url, state: "failed", message: String(body.error) },
          );
        } catch {
          settle({
            url,
            state: "failed",
            message: "This page could not reach LinkMedic. Your own connection may be the problem.",
          });
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
  };

  const switchTo = (next: "example" | "own") => {
    setMode(next);
    setPicked(0);
  };

  const summary =
    waiting > 0
      ? `Checking ${rows.length - waiting + 1} of ${rows.length}`
      : `${rows.length} ${rows.length === 1 ? "link" : "links"}, ${broken} broken`;

  return (
    <div className="panel shadow-panel overflow-hidden bg-surface">
      <div className="px-4 sm:px-5 py-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line">
        <div className="segmented" role="group" aria-label="Links to inspect">
          <button
            type="button"
            aria-pressed={mode === "example"}
            onClick={() => switchTo("example")}
          >
            {copy.exampleTab}
          </button>
          <button type="button" aria-pressed={mode === "own"} onClick={() => switchTo("own")}>
            {copy.ownTab}
          </button>
        </div>
        <p className="m-0 text-[15px] text-ink-2 num" aria-live="polite">
          {rows.length > 0 && <span className="font-semibold text-ink">{summary}</span>}
          {mode === "example" && (
            <span className="block sm:inline sm:ml-3">{copy.exampleNote}</span>
          )}
        </p>
        {reports.length > 0 && waiting === 0 && (
          <span className="sm:ml-auto">
            <CopyButton text={asMarkdown(reports)} label="Copy as Markdown" />
          </span>
        )}
      </div>

      {mode === "own" && (
        <form
          className="px-4 sm:px-5 py-5 border-b border-line"
          onSubmit={(ev) => {
            ev.preventDefault();
            void checkAll();
          }}
        >
          <label htmlFor={textId} className="block font-semibold mb-2">
            {copy.label}
          </label>
          <textarea
            id={textId}
            className="field block w-full py-3! min-h-[132px]! font-mono text-[15px]! leading-relaxed resize-y"
            spellCheck={false}
            autoCapitalize="none"
            placeholder={copy.placeholder}
            aria-describedby={`${textId}-help`}
            value={text}
            onChange={(ev) => setText(ev.target.value)}
          />
          <div className="mt-3 flex flex-col sm:flex-row sm:items-start gap-x-5 gap-y-3">
            <button type="submit" className="btn btn-primary shrink-0" disabled={!text.trim()}>
              {copy.button}
            </button>
            <p id={`${textId}-help`} className="m-0 text-[15px] text-ink-2 max-w-[64ch]">
              {copy.privacy} Up to {MAX_LINKS} links at a time.
            </p>
          </div>
          <p role="status" className="m-0 mt-3 font-semibold empty:hidden">
            {note}
          </p>
        </form>
      )}

      {rows.length > 0 && (
        <div className="lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <ul className="list-none m-0 p-0 lg:border-r border-line">
            {rows.map((row, i) => (
              <li key={row.url} className="border-b border-line lg:last:border-b-0">
                <button
                  type="button"
                  aria-expanded={i === picked}
                  onClick={() => setPicked(i)}
                  className={`w-full min-h-[52px] px-4 sm:px-5 py-3 border-0 text-left text-ink flex items-baseline gap-4 ${
                    i === picked ? "bg-inset" : "bg-transparent hover:bg-ground"
                  }`}
                >
                  <span
                    className={`flex-1 min-w-0 [overflow-wrap:anywhere] ${i === picked ? "font-semibold" : ""}`}
                  >
                    {shorten(row.url)}
                  </span>
                  <Result row={row} />
                </button>
                {i === picked && (
                  <div className="lg:hidden border-t border-line">
                    <Detail row={row} live={mode === "own"} />
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div className="hidden lg:block">
            {rows[picked] && <Detail row={rows[picked]} live={mode === "own"} />}
          </div>
        </div>
      )}
    </div>
  );
}

function Result({ row }: { row: Row }) {
  if (row.state === "waiting") return <span className="text-[15px] text-ink-2">Waiting</span>;
  if (row.state === "failed") return <span className="text-[15px] text-ink-2">Not checked</span>;
  const result = outcome(row.report);
  return (
    <span className={`text-[15px] font-semibold ${OUTCOME_TEXT[result]}`}>
      {OUTCOME_WORD[result]}
    </span>
  );
}

function Detail({ row, live }: { row: Row; live: boolean }) {
  if (row.state !== "done") {
    return (
      <p className="m-0 p-5 sm:p-6 text-ink-2" aria-live="polite">
        {row.state === "failed"
          ? row.message
          : "Following the link. This can take up to 25 seconds if the site does not answer."}
      </p>
    );
  }
  const { report } = row;
  const chain = steps(report);
  const slowest = Math.max(1, ...chain.map((s) => s.ms));
  const { text, replacement } = advise(report);
  const others = report.checks.filter(
    (c) =>
      (c.id === "certificate" || c.id === "redirects") && c.level !== "ok" && c.level !== "info",
  );

  return (
    <div className="p-5 sm:p-6">
      <ol className="list-none m-0 p-0" aria-label="Requests, in order">
        {chain.map((step, i) => (
          <li key={i} className="relative grid grid-cols-[3.4rem_minmax(0,1fr)] gap-x-4 pb-5">
            {i < chain.length - 1 && (
              <span
                className="absolute left-[1.7rem] top-8 bottom-0 w-px bg-edge"
                aria-hidden="true"
              />
            )}
            <span
              className={`num self-start h-7 grid place-items-center rounded-[5px] border border-current bg-surface text-[15px] font-semibold ${LEVEL_TEXT[step.level]}`}
            >
              {step.code}
            </span>
            <div>
              <span className="font-semibold [overflow-wrap:anywhere]">{step.url}</span>
              <div className="mt-1.5 h-1 rounded-full bg-inset overflow-hidden" aria-hidden="true">
                <div
                  className={`h-full rounded-full ${LEVEL_FILL[step.level]}`}
                  style={{ width: `max(4px, ${(step.ms / slowest) * 100}%)` }}
                />
              </div>
              <div className="mt-1.5 flex items-baseline justify-between gap-4 text-[16px] text-ink-2">
                <p className="m-0">{step.note}</p>
                <span className="num text-[15px] whitespace-nowrap">{step.ms} ms</span>
              </div>
            </div>
          </li>
        ))}
      </ol>

      <div className="border-t border-line pt-4">
        <h3 className="m-0 text-[17px] font-semibold">What to do</h3>
        <p className="m-0 mt-1 max-w-[60ch]">{text}</p>
        {replacement && (
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <code className="font-mono text-[15px]">{replacement}</code>
            <CopyButton text={replacement} label="Copy address" />
          </div>
        )}
        {others.map((c) => (
          <p key={c.id} className="m-0 mt-3 text-[16px] text-ink-2">
            <span className={`font-semibold ${LEVEL_TEXT[c.level]}`}>{c.label}.</span> {c.detail}
          </p>
        ))}
        {live && (
          <p className="m-0 mt-3">
            <a className="text-link" href={`/check/?url=${encodeURIComponent(report.target)}`}>
              Open the full report
            </a>
          </p>
        )}
      </div>
    </div>
  );
}
