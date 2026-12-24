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
        seconds: 212,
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
        seconds: 212,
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
  const [fee, setFee] = useState("68.50");
  const [clampedNote, setClampedNote] = useState(false);
  const sample = SAMPLES[index];
  const incidents = sample.rows.length;
  const minutes = (sample.rows.reduce((sum, r) => sum + r.seconds, 0) / 60).toFixed(1);
  const rawNum = Number(fee) || 0;
  const monthly = Math.min(1000, Math.max(0, rawNum));
  const credit = ((monthly / 30) * incidents).toFixed(2);

  const handleBlur = () => {
    if (rawNum > 1000) {
      setFee("1000");
      setClampedNote(true);
    } else if (rawNum < 0) {
      setFee("0");
      setClampedNote(false);
    } else {
      setClampedNote(false);
    }
  };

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
                  step="0.50"
                  value={fee}
                  onChange={(e) => {
                    setFee(e.target.value);
                    setClampedNote(Number(e.target.value) > 1000);
                  }}
                  onBlur={handleBlur}
                  className="num w-[5.8rem] h-10 px-2.5 rounded-[6px] border border-edge bg-surface text-ink font-semibold"
                />
              </span>
              {clampedNote && <span className="block text-[13px] text-backup mt-1">Max 1000</span>}
            </label>
          </div>
        </div>

        <table className="w-full border-collapse text-[16px]">
          <thead className="hidden md:table-header-group border-b border-line text-[15px] text-ink-2">
            <tr>
              <th scope="col" className="text-left font-normal pl-8 pr-4 py-3 whitespace-nowrap">
                Incident
              </th>
              <th scope="col" className="text-left font-normal px-4 py-3 whitespace-nowrap">
                Start, UTC
              </th>
              <th scope="col" className="text-left font-normal px-4 py-3 whitespace-nowrap">
                Duration
              </th>
              <th scope="col" className="text-left font-normal px-4 py-3">
                Router claimed
              </th>
              <th scope="col" className="text-left font-normal pl-4 pr-8 py-3">
                LinkMedic measured
              </th>
            </tr>
          </thead>
          <tbody>
            {sample.rows.map((r, i) => (
              <tr
                key={r.id}
                className={`block md:table-row px-5 sm:px-8 md:px-0 py-3.5 md:py-0 ${i ? "border-t border-line" : ""}`}
              >
                <td className="inline-block md:table-cell md:pl-8 md:pr-4 md:py-3.5 num font-semibold align-top whitespace-nowrap">
                  {r.id}
                </td>
                <td className="inline-block md:table-cell float-right md:float-none md:hidden num font-semibold text-freeze">
                  {duration(r.seconds)}
                </td>
                <td className="block md:table-cell md:px-4 md:py-3.5 num text-ink-2 align-top whitespace-nowrap">
                  {r.utc}
                </td>
                <td className="hidden md:table-cell md:px-4 md:py-3.5 num font-semibold text-freeze align-top whitespace-nowrap">
                  {duration(r.seconds)}
                </td>
                <td className="block md:table-cell md:px-4 md:py-3.5 align-top mt-1 md:mt-0">
                  <span className="md:hidden text-ink-2">Router: </span>
                  {r.router}
                </td>
                <td className="block md:table-cell md:pl-4 md:pr-8 md:py-3.5 align-top mt-0.5 md:mt-0">
                  <span className="md:hidden text-ink-2">LinkMedic: </span>
                  {r.measured}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="px-5 sm:px-8 py-4 border-t border-line flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <span className="text-[15px] text-ink-2 max-w-[60ch]">
            One day of your fee per distinct affected day. Your contract decides what you are owed.
          </span>
          <CopyButton text={text} label="Copy as text" />
        </div>
      </div>
    </div>
  );
}
