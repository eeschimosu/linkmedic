import { useState } from "react";
import CopyButton from "./CopyButton";

type PlugKind = "none" | "shelly" | "homey" | "tplink_matter";

const LIMITS = {
  stuck_threshold: 3,
  backup_hold_down_mins: 15,
  cycle_cooldown_mins: 120,
  max_cycles_per_24h: 4,
  plug_off_seconds: 30,
};

const PLUGS: Record<PlugKind, { label: string; plug: Record<string, unknown> }> = {
  none: { label: "No plug", plug: { driver: "mock", armed: false } },
  shelly: {
    label: "Shelly",
    plug: { driver: "shelly", base_url: "http://192.0.2.74", target_id: "0", armed: false },
  },
  homey: {
    label: "Homey Pro",
    plug: {
      driver: "homey",
      base_url: "http://192.0.2.50",
      homey_kind: "flow",
      target_id: "your-flow-id",
      token_file: "/etc/linkmedic/homey.key",
      armed: false,
    },
  },
  tplink_matter: {
    label: "TP-Link or Matter",
    plug: {
      driver: "tplink_matter",
      base_url: "http://192.0.2.90:8080",
      target_id: "modem-outlet-1",
      armed: false,
    },
  },
};

const COMMAND = "linkmedicd --config /etc/linkmedic/config.json --dry-run";

export default function ConfigBuilder() {
  const [kind, setKind] = useState<PlugKind>("none");
  const config = JSON.stringify(
    kind === "none"
      ? {
          dry_run: true,
          probe: {
            interval_seconds: 60,
            endpoints: ["1.1.1.1:443", "8.8.8.8:443", "9.9.9.9:443"],
          },
          ledger_path: "/var/lib/linkmedic/outages.jsonl",
          plug: PLUGS.none.plug,
        }
      : { dry_run: true, plug: PLUGS[kind].plug, hysteresis: LIMITS },
    null,
    2,
  );

  return (
    <div className="panel overflow-hidden">
      <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-line">
        <h3 className="m-0 mb-2.5 text-[17px] font-semibold">Which plug is the modem on?</h3>
        <div className="segmented" role="group" aria-label="Smart plug">
          {(Object.keys(PLUGS) as PlugKind[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={kind === key}
              onClick={() => setKind(key)}
            >
              {PLUGS[key].label}
            </button>
          ))}
        </div>
      </div>

      <pre
        className="m-0 px-4 sm:px-5 py-4 sm:min-h-[400px] overflow-x-auto font-mono text-[14px] leading-[1.6]"
        tabIndex={0}
        aria-label="Configuration file"
      >
        <code>{config}</code>
      </pre>

      <div className="px-4 sm:px-5 py-3.5 border-t border-line bg-ground">
        <code className="block font-mono text-[14px] leading-relaxed text-ink-2 break-words">
          {COMMAND}
        </code>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2.5">
          <CopyButton text={config} label="Copy config" />
          <CopyButton text={COMMAND} label="Copy command" />
          <span className="text-[14px] text-ink-2">
            Dry run: it logs what it would do and never switches the plug.
          </span>
        </div>
      </div>
    </div>
  );
}
