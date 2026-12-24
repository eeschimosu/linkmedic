import { useState } from "react";
import { GITHUB_REPO_URL, HOMEBREW_TAP, SITE_URL } from "../config/site";
import CopyButton from "./CopyButton";

const MODULE = "github.com/eeschimosu/linkmedic/daemon/cmd/linkmedicd@main";

const shellQuote = (s: string) => (/^[\w./:-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`);

/** Bare host when that is all there is, so commands stay short. */
const shorten = (target: string) => target.replace(/^https:\/\/([^/?]+)\/$/, "$1");

interface Snippet {
  id: string;
  tab: string;
  code: string;
  note: string;
}

function snippets(target: string, warnDays: number): Snippet[] {
  const address = shellQuote(shorten(target));
  const encoded = encodeURIComponent(shorten(target));
  const list: Snippet[] = [
    {
      id: "go",
      tab: "Go",
      code: `go run ${MODULE} check ${address}`,
      note: "Nothing to install besides Go 1.21 or later. It also tests your own line against three well-known servers, so it can tell you which side is broken.",
    },
    {
      id: "docker",
      tab: "Docker",
      code: `docker build -t linkmedicd "${GITHUB_REPO_URL}.git#main:daemon"\ndocker run --rm linkmedicd check ${address}`,
      note: "Builds the image from source, then runs the same check from your own line.",
    },
    {
      id: "action",
      tab: "GitHub Action",
      code: [
        "name: Site check",
        "on:",
        "  schedule:",
        '    - cron: "17 6 * * *"',
        "  workflow_dispatch:",
        "permissions: {}",
        "jobs:",
        "  check:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: eeschimosu/linkmedic@main",
        "        with:",
        "          urls: |",
        `            ${target}`,
        `          warn-days: "${warnDays}"`,
        "          fail-on: warn",
      ].join("\n"),
      note: "Save as .github/workflows/site-check.yml. Runs every morning and fails when the site breaks or the certificate gets close to its end.",
    },
    {
      id: "badge",
      tab: "Badge",
      code: `[![Site check](${SITE_URL}/api/v1/badge.svg?url=${encoded})](${SITE_URL}/check/?url=${encoded})`,
      note: "Paste it into a README. Refreshes about every 10 minutes and opens the full report.",
    },
  ];
  if (HOMEBREW_TAP) {
    list.unshift({
      id: "brew",
      tab: "Homebrew",
      code: `brew install ${HOMEBREW_TAP}/linkmedicd\nlinkmedicd check ${address}`,
      note: "Installs the watchdog and the site check as one command.",
    });
  }
  return list;
}

export default function RunItYourself({ target }: { target: string }) {
  const [warnDays, setWarnDays] = useState(21);
  const all = snippets(target, warnDays);
  const [tab, setTab] = useState(all[0].id);
  const current = all.find((s) => s.id === tab) ?? all[0];

  return (
    <section aria-labelledby="run-title">
      <h2 id="run-title" className="section-title m-0">
        Check from your side
      </h2>
      <p className="lede mt-3 mb-6">
        This page sees the site from outside. Run the same check at home to include your own line,
        or let GitHub run it every morning.
      </p>
      <div className="panel overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-line flex flex-wrap items-center justify-between gap-3">
          <div className="segmented" role="group" aria-label="Where to run it">
            {all.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={s.id === current.id}
                onClick={() => setTab(s.id)}
              >
                {s.tab}
              </button>
            ))}
          </div>
          {current.id === "action" && (
            <label className="text-[16px] text-ink-2 inline-flex items-center gap-2">
              Warn
              <select
                className="field-sm"
                value={warnDays}
                onChange={(ev) => setWarnDays(Number(ev.target.value))}
              >
                {[7, 14, 21, 30].map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              </select>
              before expiry
            </label>
          )}
        </div>
        <pre
          className="m-0 px-4 sm:px-5 py-5 overflow-x-auto font-mono text-[15px] leading-[1.6]"
          tabIndex={0}
          aria-label={`${current.tab} snippet`}
        >
          {current.code}
        </pre>
        <div className="px-4 sm:px-5 py-4 border-t border-line bg-ground flex flex-wrap sm:flex-nowrap items-center gap-x-5 gap-y-3">
          <CopyButton text={current.code} label="Copy" className="btn btn-quiet btn-sm shrink-0" />
          <p className="m-0 text-[16px] text-ink-2">{current.note}</p>
        </div>
      </div>
    </section>
  );
}
