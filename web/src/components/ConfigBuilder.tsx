import { useState } from "react";
import CopyButton from "./CopyButton";

type PlugKind = "none" | "shelly" | "homey" | "tplink_matter";
type InstallMethod = "docker" | "source";

const PROBE = {
  interval_seconds: 60,
  timeout_seconds: 6,
  endpoints: ["1.1.1.1:443", "8.8.8.8:443", "9.9.9.9:443"],
  dns_targets: ["1.1.1.1:53", "8.8.8.8:53"],
};

const ISP = {
  provider: "Your ISP",
  modem_model: "Bridge Modem",
  modem_mac: "00:00:5E:00:53:01",
  bridge_mode: true,
  primary_iface: "eth3",
  backup_label: "Starlink",
  account_ref: "YOUR-ACCOUNT-ID",
  monthly_fee_eur: 68.5,
};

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
    label: "TP-Link / Matter",
    plug: {
      driver: "tplink_matter",
      base_url: "http://192.0.2.90:8080",
      target_id: "modem-outlet-1",
      armed: false,
    },
  },
};

const INSTALL_CMD: Record<InstallMethod, string> = {
  docker:
    "git clone https://github.com/eeschimosu/linkmedic && cd linkmedic/daemon && docker build -t linkmedicd .",
  source:
    "git clone https://github.com/eeschimosu/linkmedic && cd linkmedic/daemon && go build -o /usr/local/bin/linkmedicd ./cmd/linkmedicd",
};

const RUN_CMD: Record<InstallMethod, string> = {
  docker:
    "docker run -d --name linkmedicd -p 127.0.0.1:8742:8742 -v /etc/linkmedic:/etc/linkmedic:ro -v /var/lib/linkmedic:/var/lib/linkmedic linkmedicd --config /etc/linkmedic/config.json --dry-run",
  source: "linkmedicd --config /etc/linkmedic/config.json --dry-run",
};

export default function ConfigBuilder() {
  const [install, setInstall] = useState<InstallMethod>("docker");
  const [kind, setKind] = useState<PlugKind>("none");

  const configObj =
    kind === "none"
      ? {
          dry_run: true,
          gateway_host: "192.0.2.1",
          isp: ISP,
          probe: PROBE,
          ledger_path: "/var/lib/linkmedic/outages.jsonl",
          plug: PLUGS.none.plug,
        }
      : {
          dry_run: true,
          gateway_host: "192.0.2.1",
          isp: ISP,
          probe: PROBE,
          hysteresis: LIMITS,
          ledger_path: "/var/lib/linkmedic/outages.jsonl",
          plug: PLUGS[kind].plug,
        };

  const config = JSON.stringify(configObj, null, 2);
  const installCommand = INSTALL_CMD[install];
  const runCommand = RUN_CMD[install];

  return (
    <div className="panel overflow-hidden">
      <div className="px-4 sm:px-5 py-4 border-b border-line bg-ground">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <h3 className="m-0 text-[16px] font-semibold">1. Get linkmedicd</h3>
          <div className="segmented" role="group" aria-label="Install method">
            <button
              type="button"
              aria-pressed={install === "docker"}
              onClick={() => setInstall("docker")}
            >
              Docker
            </button>
            <button
              type="button"
              aria-pressed={install === "source"}
              onClick={() => setInstall("source")}
            >
              Build from source
            </button>
          </div>
        </div>
        <code className="block font-mono text-[13.5px] leading-relaxed text-ink-2 break-all">
          {installCommand}
        </code>
        <div className="mt-2.5">
          <CopyButton text={installCommand} label="Copy install" />
        </div>
      </div>

      <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-line">
        <h3 className="m-0 mb-2.5 text-[16px] font-semibold">
          2. Save as <code className="font-mono text-[14px]">/etc/linkmedic/config.json</code>
        </h3>
        <div
          className="segmented max-[480px]:grid max-[480px]:grid-cols-2 max-[480px]:w-full"
          role="group"
          aria-label="Smart plug"
        >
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

      <div className="relative">
        <pre
          className="m-0 px-4 sm:px-5 py-4 max-h-[340px] overflow-auto font-mono text-[13.5px] leading-[1.55]"
          tabIndex={0}
          aria-label="Configuration file"
        >
          <code>{config}</code>
        </pre>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-surface to-transparent"
        />
      </div>

      <div className="px-4 sm:px-5 py-3.5 border-t border-line bg-ground">
        <h3 className="m-0 mb-1.5 text-[16px] font-semibold">3. Run in safe dry-run mode</h3>
        <code className="block font-mono text-[13.5px] leading-relaxed text-ink-2 break-all">
          {runCommand}
        </code>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2.5">
          <CopyButton text={config} label="Copy config" />
          <CopyButton text={runCommand} label="Copy run command" />
          <span className="text-[14px] text-ink-2">
            Dry run logs every decision and never switches a relay.
          </span>
        </div>
      </div>
    </div>
  );
}
