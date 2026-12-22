import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  clock,
  CUT_AT,
  DURATION,
  FAILOVER_AT,
  FREEZE_AT,
  HEALED_AT,
  MANUAL_FIX_AT,
  MOMENTS,
  type Mode,
  POWER_BACK_AT,
  readingsAt,
  type Signal,
  TICK,
} from "../lib/incident";

const W = 1000;
const PLAY_MS = 9000;
const INK: Record<Signal, string> = {
  ok: "var(--ok)",
  freeze: "var(--freeze)",
  backup: "var(--backup)",
  off: "var(--ink-3)",
};
const RESTING_AT: Record<Mode, number> = { linkmedic: 240, router: 1500 };

interface Segment {
  d: string;
  signal: Signal;
}

const px = (mode: Mode, t: number) => ((t / DURATION[mode]) * W).toFixed(1);

/** One lead of the chart: a beat per passing check, a flat line when checks fail. 100 units high. */
function lead(mode: Mode, from: number, to: number, signal: Signal, beats: boolean): Segment {
  const base = 72;
  let d = `M ${px(mode, from)} ${base}`;
  if (beats) {
    for (let t = 30; t + 10 <= to; t += 60) {
      if (t - 10 < from) continue;
      d += ` L ${px(mode, t - 9)} ${base} L ${px(mode, t - 6)} ${base + 9} L ${px(mode, t)} 30`;
      d += ` L ${px(mode, t + 6)} ${base + 15} L ${px(mode, t + 10)} ${base}`;
    }
  }
  return { d: `${d} L ${px(mode, to)} ${base}`, signal };
}

function buildLeads(mode: Mode): { router: Segment[]; real: Segment[]; plug: Segment[] } {
  const end = DURATION[mode];
  const off = mode === "linkmedic" ? CUT_AT : MANUAL_FIX_AT - 60;
  const on = mode === "linkmedic" ? POWER_BACK_AT : MANUAL_FIX_AT;
  const plug: Segment[] = [
    {
      d: `M 0 48 H ${px(mode, off)} V 88 H ${px(mode, on)} V 48 H ${W}`,
      signal: "off",
    },
  ];
  if (mode === "router") {
    return {
      router: [lead(mode, 0, end, "ok", true)],
      real: [
        lead(mode, 0, FREEZE_AT, "ok", true),
        lead(mode, FREEZE_AT, MANUAL_FIX_AT, "freeze", false),
        lead(mode, MANUAL_FIX_AT, end, "ok", true),
      ],
      plug,
    };
  }
  return {
    router: [
      lead(mode, 0, CUT_AT, "ok", true),
      lead(mode, CUT_AT, HEALED_AT, "off", false),
      lead(mode, HEALED_AT, end, "ok", true),
    ],
    real: [
      lead(mode, 0, FREEZE_AT, "ok", true),
      lead(mode, FREEZE_AT, FAILOVER_AT, "freeze", false),
      lead(mode, FAILOVER_AT, HEALED_AT, "backup", true),
      lead(mode, HEALED_AT, end, "ok", true),
    ],
    plug,
  };
}

function Trace({ segments }: { segments: Segment[] }) {
  return segments.map((s) => (
    <path
      key={s.d}
      d={s.d}
      stroke={INK[s.signal]}
      fill="none"
      strokeWidth={2.25}
      strokeLinejoin="round"
      vectorEffect="non-scaling-stroke"
    />
  ));
}

function Lead({
  id,
  name,
  className,
  playhead,
  children,
}: {
  id: string;
  name: string;
  className: string;
  playhead: number;
  children: ReactNode;
}) {
  return (
    <div className={`relative ${className}`}>
      <svg
        viewBox={`0 0 ${W} 100`}
        preserveAspectRatio="none"
        className="absolute inset-0 w-full h-full"
        aria-hidden="true"
      >
        <clipPath id={`past-${id}`}>
          <rect width={playhead * W} height="100" />
        </clipPath>
        <g opacity="0.32">{children}</g>
        <g clipPath={`url(#past-${id})`}>{children}</g>
      </svg>
      <span className="absolute left-3 sm:left-4 top-1 px-1 bg-surface text-[14px] leading-5 font-semibold text-ink">
        {name}
      </span>
    </div>
  );
}

const cell = (i: number) =>
  `px-3 sm:px-5 border-line ${i % 2 ? "border-l" : ""} ${i > 1 ? "border-t md:border-t-0" : ""} ${i === 2 ? "md:border-l" : ""}`;

export default function FreezeRecorder() {
  const [mode, setMode] = useState<Mode>("linkmedic");
  const [t, setT] = useState<number>(RESTING_AT.linkmedic);
  const [playing, setPlaying] = useState(false);
  const raf = useRef(0);

  const stop = useCallback(() => {
    cancelAnimationFrame(raf.current);
    setPlaying(false);
  }, []);

  const play = useCallback((next: Mode) => {
    cancelAnimationFrame(raf.current);
    setMode(next);
    const end = DURATION[next];
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setT(end);
      return;
    }
    setPlaying(true);
    const started = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - started) / PLAY_MS));
      setT(k * end);
      if (k < 1) raf.current = requestAnimationFrame(step);
      else setPlaying(false);
    };
    raf.current = requestAnimationFrame(step);
  }, []);

  useEffect(() => {
    // The WebMCP simulate_wan_outage tool plays this same chart.
    const onSimulate = (ev: Event) => {
      const detail = (ev as CustomEvent<{ mode?: string }>).detail;
      play(detail?.mode === "unprotected" ? "router" : "linkmedic");
    };
    window.addEventListener("linkmedic:simulate", onSimulate);
    return () => {
      window.removeEventListener("linkmedic:simulate", onSimulate);
      cancelAnimationFrame(raf.current);
    };
  }, [play]);

  const leads = useMemo(() => buildLeads(mode), [mode]);
  const moments = MOMENTS[mode];
  const active = moments.reduce((found, m, i) => (t >= m.at ? i : found), 0);
  const majors = DURATION[mode] / TICK[mode];
  const playhead = t / DURATION[mode];

  const choose = (next: Mode) => {
    stop();
    setMode(next);
    setT(RESTING_AT[next]);
  };

  return (
    <div className="panel shadow-panel overflow-hidden" id="recorder">
      <div className="flex flex-wrap items-center justify-between gap-x-2 sm:gap-x-5 gap-y-2.5 px-3 sm:px-4 py-2.5 border-b border-line">
        <div
          className="segmented max-[380px]:[&>button]:px-2!"
          role="group"
          aria-label="Compare the same freeze"
        >
          <button
            type="button"
            aria-pressed={mode === "linkmedic"}
            onClick={() => choose("linkmedic")}
          >
            With LinkMedic
          </button>
          <button type="button" aria-pressed={mode === "router"} onClick={() => choose("router")}>
            Router alone
          </button>
        </div>
        <p className="m-0 order-3 md:order-none w-full md:w-auto text-[16px] text-ink-2">
          {mode === "linkmedic" ? (
            <>
              Offline for <strong className="font-semibold text-ink">2 min 20 s</strong>, then on
              Starlink
            </>
          ) : (
            <>
              Offline for <strong className="font-semibold text-freeze">42 minutes</strong>, until
              someone unplugs it
            </>
          )}
        </p>
        <button
          type="button"
          className="btn btn-quiet btn-sm w-[6.4rem] max-[420px]:w-auto"
          aria-label={playing ? "Pause" : "Replay"}
          onClick={() => (playing ? stop() : play(mode))}
        >
          <svg width="11" height="12" viewBox="0 0 11 12" fill="currentColor" aria-hidden="true">
            <path d={playing ? "M1 0h3v12H1zM7 0h3v12H7z" : "M0 0v12l11-6z"} />
          </svg>
          <span className="max-[420px]:hidden">{playing ? "Pause" : "Replay"}</span>
        </button>
      </div>

      <div
        className="chart-paper relative [--row:45px] sm:[--row:50px] lg:[--row:60px]"
        style={{ "--majors": majors } as CSSProperties}
      >
        <Lead
          id="router"
          name="Router reports"
          className="h-[90px] sm:h-[100px] lg:h-[120px]"
          playhead={playhead}
        >
          <Trace segments={leads.router} />
        </Lead>
        <Lead
          id="real"
          name="LinkMedic measures"
          className="h-[90px] sm:h-[100px] lg:h-[120px]"
          playhead={playhead}
        >
          <Trace segments={leads.real} />
        </Lead>
        <Lead
          id="plug"
          name="Modem power"
          className="h-[45px] sm:h-[50px] lg:h-[60px]"
          playhead={playhead}
        >
          <Trace segments={leads.plug} />
        </Lead>

        <div className="relative h-7 border-t border-line bg-surface num text-[13px] leading-7 text-ink-3">
          {Array.from({ length: majors }, (_, i) => i * TICK[mode]).map((s, i) => (
            <span
              key={s}
              className={`absolute top-0 pl-1.5 ${i % 2 ? "hidden sm:inline" : ""} ${Math.abs(s / DURATION[mode] - playhead + 0.02) < 0.045 ? "invisible" : ""}`}
              style={{ left: `${(s / DURATION[mode]) * 100}%` }}
            >
              {clock(s)}
            </span>
          ))}
        </div>

        <div
          className="absolute inset-y-0 w-px bg-ink pointer-events-none"
          style={{ left: `calc(${playhead} * (100% - 1px))` }}
        >
          <span
            className="absolute bottom-0 px-2 h-7 leading-7 bg-ink text-ground num text-[13px] font-semibold"
            style={{ transform: `translateX(${-playhead * 100}%)` }}
          >
            {clock(t)}
          </span>
        </div>
        <input
          type="range"
          className="scrub"
          min={0}
          max={DURATION[mode]}
          step={1}
          value={Math.round(t)}
          aria-label="Move through the freeze"
          aria-valuetext={`${clock(t)}, ${moments[active].title}`}
          onChange={(e) => {
            stop();
            setT(Number(e.target.value));
          }}
        />
        <span className="scrub-ring absolute inset-0 pointer-events-none" />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 border-t border-line">
        {moments.map((m, i) => (
          <button
            key={m.title}
            type="button"
            aria-pressed={active === i}
            onClick={() => {
              stop();
              setT(m.at === CUT_AT ? FAILOVER_AT : m.at);
            }}
            className={`min-w-0 text-left py-2 ${cell(i)} ${active === i ? "bg-inset" : "bg-surface hover:bg-ground"}`}
          >
            <span className="num block text-[15px] font-semibold" style={{ color: INK[m.signal] }}>
              {clock(m.at)}
            </span>
            <span className="block text-[15px] leading-snug text-ink">{m.title}</span>
          </button>
        ))}
      </div>

      <dl className="m-0 grid grid-cols-2 md:grid-cols-4 border-t border-line">
        {readingsAt(mode, t).map((r, i) => (
          <div key={r.label} className={`py-2.5 ${cell(i)}`}>
            <dt className="text-[14px] text-ink-3">{r.label}</dt>
            <dd
              className="num m-0 text-[16px] sm:text-[17px] font-semibold leading-snug"
              style={{ color: r.signal === "off" ? "var(--ink)" : INK[r.signal] }}
            >
              {r.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
