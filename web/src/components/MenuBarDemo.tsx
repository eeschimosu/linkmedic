import { useEffect, useRef, useState } from "react";

type HudState = "healthy" | "freeze" | "backup";

const STATES: Record<
  HudState,
  {
    tab: string;
    status: string;
    title: string;
    detail: string;
    main: string;
    backup: string;
    cycles: string;
    note: string;
  }
> = {
  healthy: {
    tab: "Healthy",
    status: "14 ms",
    title: "Primary WAN Verified",
    detail: "Home · Dry-Run Safe",
    main: "14 ms",
    backup: "28 ms",
    cycles: "1/4",
    note: "All three checks passed: 1.1.1.1, 8.8.8.8 and 9.9.9.9.",
  },
  freeze: {
    tab: "Freeze",
    status: "FREEZE",
    title: "Silent Bridge Freeze",
    detail: "Link up · DNS 15 ms · TCP 0/3",
    main: "TCP dead",
    backup: "27 ms",
    cycles: "1/4",
    note: "The router still reports this line as healthy.",
  },
  backup: {
    tab: "On Starlink",
    status: "Starlink",
    title: "Modem Restarting",
    detail: "Plug cycled · Backup active",
    main: "Booting",
    backup: "Active",
    cycles: "2/4",
    note: "The plug is locked for two hours after this restart.",
  },
};

const COLOR: Record<HudState, string> = {
  healthy: "var(--ok)",
  freeze: "var(--freeze)",
  backup: "var(--backup)",
};

export default function MenuBarDemo() {
  const [state, setState] = useState<HudState>("freeze");
  const [confirming, setConfirming] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const hud = STATES[state];

  useEffect(() => {
    if (confirming) {
      cancelRef.current?.focus();
    }
  }, [confirming]);

  const pick = (next: HudState, focusTitle = false) => {
    setState(next);
    setConfirming(false);
    if (focusTitle) {
      queueMicrotask(() => titleRef.current?.focus());
    }
  };

  const cancelConfirm = () => {
    setConfirming(false);
    queueMicrotask(() => triggerRef.current?.focus());
  };

  const tiles = [
    { label: "Primary WAN", value: hud.main, color: COLOR[state] },
    {
      label: "Starlink",
      value: hud.backup,
      color: state === "backup" ? "var(--backup)" : "var(--ok)",
    },
    { label: "24h cap", value: hud.cycles, color: "var(--ink)" },
  ];

  return (
    <div>
      <div className="segmented" role="group" aria-label="Show the menu bar app in this state">
        {(Object.keys(STATES) as HudState[]).map((key) => (
          <button key={key} type="button" aria-pressed={state === key} onClick={() => pick(key)}>
            {STATES[key].tab}
          </button>
        ))}
      </div>

      <div className="mt-4 rounded-[12px] border border-line bg-inset overflow-hidden">
        <div className="h-8 px-4 flex items-center justify-between bg-surface border-b border-line text-[14px]">
          <span className="flex gap-4">
            <strong className="font-semibold">Finder</strong>
            <span className="hidden sm:inline text-ink-2">File</span>
            <span className="hidden sm:inline text-ink-2">Edit</span>
            <span className="hidden sm:inline text-ink-2">View</span>
          </span>
          <span className="flex items-center gap-3.5 num">
            <span className="inline-flex items-center gap-1.5 px-2 h-6 rounded-[5px] bg-inset font-semibold">
              <svg width="15" height="11" viewBox="0 0 15 11" fill="none" aria-hidden="true">
                <path
                  d={state === "freeze" ? "M0 6h15" : "M0 6h3.500l2-5 3 9 2-4H15"}
                  stroke={COLOR[state]}
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                  strokeDasharray={state === "freeze" ? "3 2" : undefined}
                />
              </svg>
              {hud.status}
            </span>
            <span className="text-ink-2">14:56</span>
          </span>
        </div>

        <div className="px-3 sm:px-6 pt-2 pb-8">
          <div className="ml-auto max-w-[340px] rounded-[12px] bg-surface border border-line shadow-panel p-4">
            <div className="flex items-start gap-2.5" aria-live="polite">
              <span
                className="mt-2 w-2.5 h-2.5 rounded-full shrink-0"
                style={{ background: COLOR[state] }}
              />
              <div>
                <div ref={titleRef} tabIndex={-1} className="font-semibold outline-none">
                  {hud.title}
                </div>
                <div className="num text-[14px] text-ink-2">{hud.detail}</div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 mt-3">
              {tiles.map((tile) => (
                <div key={tile.label} className="rounded-[8px] border border-line p-2">
                  <div className="text-[13px] text-ink-3">{tile.label}</div>
                  <div
                    className="num text-[14px] font-semibold whitespace-nowrap"
                    style={{ color: tile.color }}
                  >
                    {tile.value}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-3 rounded-[8px] border border-line bg-ground h-[44px] px-2 flex items-center overflow-hidden">
              <svg
                width="100%"
                height="36"
                viewBox="0 0 280 36"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {state === "healthy" && (
                  <>
                    <polyline
                      fill="none"
                      stroke="var(--ok)"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points="4,16 40,15 76,17 112,14 148,16 184,15 220,16 274,15"
                    />
                    <circle cx="274" cy="15" r="3.5" fill="var(--ok)" />
                  </>
                )}
                {state === "freeze" && (
                  <>
                    <polyline
                      fill="none"
                      stroke="var(--ok)"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      points="4,16 60,15 116,17 172,15 204,16"
                    />
                    <polyline
                      fill="none"
                      stroke="var(--freeze)"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeDasharray="6 4"
                      points="204,16 220,31 274,31"
                    />
                    <circle cx="274" cy="31" r="3.5" fill="var(--freeze)" />
                  </>
                )}
                {state === "backup" && (
                  <>
                    <polyline
                      fill="none"
                      stroke="var(--ok)"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      points="4,16 70,15 130,16"
                    />
                    <polyline
                      fill="none"
                      stroke="var(--freeze)"
                      strokeWidth="2.2"
                      strokeDasharray="6 4"
                      points="130,16 144,31 196,31"
                    />
                    <polyline
                      fill="none"
                      stroke="var(--backup)"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      points="196,31 208,21 242,22 274,20"
                    />
                    <circle cx="274" cy="20" r="3.5" fill="var(--backup)" />
                  </>
                )}
              </svg>
            </div>

            <p
              className="m-0 mt-2.5 text-[14px] leading-snug text-ink-2 min-h-[2.4em]"
              aria-live="polite"
            >
              {hud.note}
            </p>

            <div className="mt-3 pt-3 border-t border-line min-h-[52px]">
              {confirming ? (
                <>
                  <p className="m-0 mb-2 text-[14px] font-semibold text-freeze">
                    Cut modem power for 30 s?
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => pick("backup", true)}
                    >
                      Confirm cycle
                    </button>
                    <button
                      ref={cancelRef}
                      type="button"
                      className="btn btn-sm btn-quiet"
                      onClick={cancelConfirm}
                    >
                      Cancel
                    </button>
                  </div>
                </>
              ) : (
                <button
                  ref={triggerRef}
                  type="button"
                  className="btn btn-sm btn-quiet w-full"
                  disabled={state === "backup"}
                  onClick={() => setConfirming(true)}
                >
                  {state === "backup" ? (
                    <>
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        aria-hidden="true"
                      >
                        <rect x="3" y="7" width="10" height="7" rx="1.5" />
                        <path d="M5 7V5a3 3 0 0 1 6 0v2" />
                      </svg>
                      Locked for 2 h
                    </>
                  ) : (
                    "Guarded Power Cycle..."
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
