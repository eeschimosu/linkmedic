import { useState } from "react";
import CopyButton from "./CopyButton";

interface Sample {
  label: string;
  modem: string;
  mac: string;
  rows: { id: string; utc: string; seconds: number; router: string; measured: string }[];
}

const SAMPLES: Sample[] = [
  {
    label: "Cable modem",
    modem: "DOCSIS 3.1 modem in bridge mode",
    mac: "00:00:5E:00:53:01",
    rows: [
      {
        id: "OUT-SIM-004",
        utc: "2026-12-20 11:14",
        seconds: 332,
        router: "Healthy, DNS 15 ms",
        measured: "0 of 3 connections. Restarted through the plug.",
      },
      {
        id: "OUT-SIM-003",
        utc: "2026-12-19 03:34",
        seconds: 2580,
        router: "Healthy, no DNS loss",
        measured: "0 of 3 connections, link up throughout. Restarted by hand.",
      },
      {
        id: "OUT-SIM-002",
        utc: "2026-12-14 18:09",
        seconds: 1380,
        router: "Healthy, link up",
        measured: "0 of 3 connections. Backup line carried traffic.",
      },
      {
        id: "OUT-SIM-001",
        utc: "2026-12-09 17:29",
        seconds: 1080,
        router: "Healthy, ping fine",
        measured: "0 of 3 connections, link up throughout.",
      },
    ],
  },
  {
    label: "Fiber box",
    modem: "GPON fiber box in bridge mode",
    mac: "00:00:5E:00:53:02",
    rows: [
      {
        id: "OUT-SIM-103",
        utc: "2026-12-18 09:22",
        seconds: 332,
        router: "Healthy, DNS 12 ms",
        measured: "0 of 3 connections. Restarted through the plug.",
      },
      {
        id: "OUT-SIM-102",
        utc: "2026-12-12 14:40",
        seconds: 1190,
        router: "Healthy, ping 11 ms",
        measured: "0 of 3 connections. New sessions dropped.",
      },
      {
        id: "OUT-SIM-101",
        utc: "2026-12-04 20:11",
        seconds: 1084,
        router: "Healthy, link up",
        measured: "0 of 3 connections. Recorded in watch-only mode.",
      },
    ],
  },
];

const duration = (s: number) => `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;

export default function DossierPreview() {
  const [index, setIndex] = useState(0);
  const [fee, setFee] = useState("60");
  const sample = SAMPLES[index];
  const incidents = sample.rows.length;
  const minutes = (sample.rows.reduce((sum, r) => sum + r.seconds, 0) / 60).toFixed(1);
  const monthly = Math.min(1000, Math.max(0, Number(fee) || 0));
  const credit = ((monthly / 30) * incidents).toFixed(2);

  const text = [
    `Outage report (simulated sample)`,
    `Modem: ${sample.modem}, MAC ${sample.mac}`,
    `Freezes: ${incidents}, ${minutes} minutes in total`,
    ...sample.rows.map(
      (r) =>
        `- ${r.id}, ${r.utc} UTC, ${duration(r.seconds)}. Router: ${r.router}. LinkMedic: ${r.measured}`,
    ),
    `Credit estimate: EUR ${monthly.toFixed(2)} / 30 days x ${incidents} days affected = EUR ${credit}`,
  ].join("\n");

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 mb-4">
        <div className="segmented" role="group" aria-label="Sample report">
          {SAMPLES.map((s, i) => (
            <button
              key={s.label}
              type="button"
              aria-pressed={index === i}
              onClick={() => setIndex(i)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <span className="text-[15px] text-ink-2">Simulated sample report</span>
      </div>

      <div className="bg-surface border border-line rounded-[4px] shadow-panel overflow-hidden">
        <div className="h-1.5 bg-action" />
        <div className="px-5 sm:px-8 pt-6 pb-5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h3 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">{sample.modem}</h3>
          <span className="num text-[15px] text-ink-2">MAC {sample.mac}</span>
        </div>

        <div className="grid sm:grid-cols-[1fr_1fr_1.7fr] border-y border-line">
          <div className="px-5 sm:px-8 py-4">
            <div className="text-[15px] text-ink-2">Freezes</div>
            <div className="num text-[24px] font-semibold text-freeze">{incidents}</div>
          </div>
          <div className="px-5 py-4 border-t sm:border-t-0 sm:border-l border-line">
            <div className="text-[15px] text-ink-2">Time offline</div>
            <div className="num text-[24px] font-semibold">{minutes} min</div>
          </div>
          <div className="px-5 py-4 border-t sm:border-t-0 sm:border-l border-line flex flex-wrap items-start gap-x-8 gap-y-3">
            <div>
              <div className="text-[15px] text-ink-2">Credit estimate</div>
              <div className="num text-[24px] font-semibold text-ok" aria-live="polite">
                EUR {credit}
              </div>
            </div>
            <label className="text-[15px] text-ink-2">
              Your monthly fee
              <span className="flex items-center gap-2 text-ink">
                EUR
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={1000}
                  value={fee}
                  onChange={(e) => setFee(e.target.value)}
                  className="num w-[5.5rem] h-10 px-2.5 rounded-[6px] border border-edge bg-surface text-ink font-semibold"
                />
              </span>
            </label>
          </div>
        </div>

        <div className="hidden md:grid grid-cols-[8.5rem_10rem_6.5rem_1fr_1.5fr] gap-x-5 px-8 py-3 border-b border-line text-[15px] text-ink-2">
          <span>Incident</span>
          <span>Start, UTC</span>
          <span>Duration</span>
          <span>Router claimed</span>
          <span>LinkMedic measured</span>
        </div>
        <ul className="list-none m-0 p-0">
          {sample.rows.map((r, i) => (
            <li
              key={r.id}
              className={`grid grid-cols-2 md:grid-cols-[8.5rem_10rem_6.5rem_1fr_1.5fr] gap-x-5 gap-y-1 px-5 sm:px-8 py-3.5 text-[16px] ${i ? "border-t border-line" : ""}`}
            >
              <span className="num font-semibold">{r.id}</span>
              <span className="num text-ink-2 row-start-2 md:row-start-auto col-span-2 md:col-span-1">
                {r.utc}
              </span>
              <span className="num font-semibold text-freeze text-right md:text-left">
                {duration(r.seconds)}
              </span>
              <span className="col-span-2 md:col-span-1">
                <span className="md:hidden text-ink-2">Router: </span>
                {r.router}
              </span>
              <span className="col-span-2 md:col-span-1">
                <span className="md:hidden text-ink-2">LinkMedic: </span>
                {r.measured}
              </span>
            </li>
          ))}
        </ul>

        <div className="px-5 sm:px-8 py-4 border-t border-line flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <span className="text-[15px] text-ink-2 max-w-[60ch]">
            One day of your fee per freeze. Your contract decides what you are owed.
          </span>
          <CopyButton text={text} label="Copy as text" />
        </div>
      </div>
    </div>
  );
}
