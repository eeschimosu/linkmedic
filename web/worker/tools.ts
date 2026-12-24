export interface SimulateArgs {
  mode?: "protected" | "unprotected";
  stuck_threshold?: number;
  plug_off_seconds?: number;
  backup_wan?: string;
  isp_provider?: string;
}

export interface DossierArgs {
  provider?: string;
  modem_model?: string;
  modem_mac?: string;
  bridge_mode?: boolean;
  monthly_fee_eur?: number;
  incident_count?: number;
  total_downtime_minutes?: number;
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, Math.round(val)));
}

function safeString(val: unknown, fallback: string, maxLen = 80): string {
  if (typeof val !== "string") return fallback;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLen) : fallback;
}

function normalizeHost(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  try {
    const u = new URL(s.includes("://") ? s : `http://${s}`);
    return u.hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return s.split("/")[0].replace(/:\d+$/, "").toLowerCase().replace(/\.+$/, "");
  }
}

export function simulateWanOutage(raw: Record<string, unknown> = {}) {
  const args = raw as SimulateArgs;
  const mode = args.mode === "unprotected" ? "unprotected" : "protected";
  const stuckThreshold = clampInt(args.stuck_threshold, 3, 2, 8);
  const plugOffSeconds = clampInt(args.plug_off_seconds, 30, 15, 120);
  const backupWan = safeString(args.backup_wan, "Starlink", 40);
  const ispProvider = safeString(args.isp_provider, "Sample Cable ISP", 40);

  if (mode === "unprotected") {
    return {
      mode,
      simulated_only: true,
      hardware_touched: false,
      isp_provider: ispProvider,
      backup_wan: backupWan,
      total_outage_seconds: 2580,
      call_survived: false,
      verdict: `Standard router WAN SLA stayed green because Ethernet carrier and DNS (15 ms) kept responding while every new TCP/TLS flow black-holed for 43 minutes.`,
      timeline: [
        {
          offset_s: 0,
          state: "HEALTHY",
          carrier: "UP",
          dns_ok: true,
          tcp_passed: "3/3",
          active_wan: ispProvider,
        },
        {
          offset_s: 42,
          state: "SILENT_FREEZE",
          carrier: "UP",
          dns_ok: true,
          tcp_passed: "0/3",
          active_wan: `${ispProvider} (black-hole)`,
        },
        {
          offset_s: 1260,
          state: "SILENT_FREEZE",
          carrier: "UP",
          dns_ok: true,
          tcp_passed: "0/3",
          active_wan: `${ispProvider} (black-hole)`,
        },
        {
          offset_s: 2580,
          state: "RECOVERED_MANUAL",
          carrier: "UP",
          dns_ok: true,
          tcp_passed: "3/3",
          active_wan: ispProvider,
        },
      ],
    };
  }

  const triggerSeconds = stuckThreshold * 60;
  const totalRecoverySeconds = triggerSeconds + plugOffSeconds + 182;

  return {
    mode,
    simulated_only: true,
    hardware_touched: false,
    isp_provider: ispProvider,
    backup_wan: backupWan,
    stuck_threshold: stuckThreshold,
    plug_off_seconds: plugOffSeconds,
    failover_switch_seconds: 2,
    total_primary_recovery_seconds: totalRecoverySeconds,
    cooldown_armed_minutes: 120,
    call_survived: true,
    verdict: `LinkMedic caught the silent bridge-mode freeze after ${stuckThreshold} failed TCP/TLS ticks, cycled the smart plug (${plugOffSeconds}s OFF -> ON), failed over to ${backupWan} in ~2s, and locked a 120-minute anti-boot-loop cooldown.`,
    timeline: [
      {
        offset_s: 0,
        state: "HEALTHY",
        carrier: "UP",
        dns_ok: true,
        tcp_passed: "3/3",
        active_wan: ispProvider,
      },
      {
        offset_s: 42,
        state: "DEGRADED",
        carrier: "UP",
        dns_ok: true,
        tcp_passed: "0/3",
        active_wan: ispProvider,
      },
      {
        offset_s: triggerSeconds,
        state: "CYCLING_PLUG",
        carrier: "DOWN (<1s)",
        dns_ok: true,
        tcp_passed: "3/3 via backup",
        active_wan: backupWan,
      },
      {
        offset_s: totalRecoverySeconds,
        state: "COOLDOWN_LOCKED",
        carrier: "UP",
        dns_ok: true,
        tcp_passed: "3/3",
        active_wan: ispProvider,
      },
    ],
  };
}

export function generateIspEscalationDossier(raw: Record<string, unknown> = {}) {
  const args = raw as DossierArgs;
  const hasUserInputs =
    typeof args.provider === "string" ||
    typeof args.modem_model === "string" ||
    typeof args.incident_count === "number";
  const provider = safeString(args.provider, "Sample Cable ISP", 60);
  const modemModel = safeString(args.modem_model, "DOCSIS 3.1 Bridge Modem", 60);
  const modemMac = safeString(args.modem_mac, "00:00:5E:00:53:01", 32);
  const bridgeMode = typeof args.bridge_mode === "boolean" ? args.bridge_mode : true;
  const monthlyFee =
    typeof args.monthly_fee_eur === "number" &&
    Number.isFinite(args.monthly_fee_eur) &&
    args.monthly_fee_eur >= 0
      ? Math.min(1000, args.monthly_fee_eur)
      : 68.5;
  const incidents = clampInt(args.incident_count, 4, 1, 50);
  const downtimeMins =
    typeof args.total_downtime_minutes === "number" &&
    Number.isFinite(args.total_downtime_minutes) &&
    args.total_downtime_minutes > 0
      ? Math.min(10000, Number(args.total_downtime_minutes.toFixed(1)))
      : 87.5;

  const estimatedCredit = Number(((monthlyFee / 30) * incidents).toFixed(2));
  const modeLabel = bridgeMode
    ? "bridge mode (ruling out customer LAN/NAT routing)"
    : "router mode";
  const sourceLabel = hasUserInputs ? "USER-SUPPLIED TEMPLATE" : "SIMULATED SAMPLE";

  const summary = `[${sourceLabel}] ${incidents} TCP/TLS egress outage(s) totaling ${downtimeMins} minutes on ${provider} modem ${modemModel} (MAC ${modemMac}) in ${modeLabel}.`;

  const markdown = [
    `# ISP Escalation & Refund Dossier (${sourceLabel}): ${provider}`,
    "",
    `- **Source:** ${sourceLabel} (generated by read-only edge template tool, not live daemon logs)`,
    `- **Modem Hardware:** ${modemModel} (MAC \`${modemMac}\`) — ${modeLabel}`,
    `- **Incidents:** ${incidents} (${downtimeMins} min total downtime)`,
    `- **Illustrative Pro-Rata SLA Credit:** EUR ${estimatedCredit.toFixed(2)}`,
    "",
    "## Executive Summary",
    "",
    summary,
    "",
    "## Requested Escalation Action",
    "",
    `1. Replace modem hardware \`${modemModel}\` with a different hardware revision or model.`,
    "2. Provide upstream DOCSIS/fiber signal telemetry and modem event logs for the logged outage windows.",
    `3. Apply SLA service credit of EUR ${estimatedCredit.toFixed(2)}.`,
  ].join("\n");

  return {
    simulated_sample: !hasUserInputs,
    source: sourceLabel,
    provider,
    modem_model: modemModel,
    modem_mac: modemMac,
    bridge_mode: bridgeMode,
    verified_incidents: incidents,
    total_downtime_minutes: downtimeMins,
    estimated_credit_eur: estimatedCredit,
    executive_summary: summary,
    markdown_report: markdown,
  };
}

function readStrictInt(
  raw: Record<string, unknown>,
  key: string,
  fallback: number,
  violations: string[],
): number {
  if (!(key in raw) || raw[key] === undefined) return fallback;
  const v = raw[key];
  if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v)) {
    violations.push(`${key} must be a finite integer (received ${typeof v})`);
    return fallback;
  }
  return v;
}

export function validateWatchdogHysteresis(raw: Record<string, unknown> = {}) {
  const violations: string[] = [];

  const stuckThreshold = readStrictInt(raw, "stuck_threshold", 3, violations);
  const backupHoldDown = readStrictInt(raw, "backup_hold_down_mins", 15, violations);
  const cycleCooldown = readStrictInt(raw, "cycle_cooldown_mins", 120, violations);
  const maxCycles = readStrictInt(raw, "max_cycles_per_24h", 4, violations);
  const plugOff = readStrictInt(raw, "plug_off_seconds", 30, violations);
  const bootGrace = readStrictInt(raw, "modem_boot_grace_secs", 240, violations);
  const endpoints = readStrictInt(raw, "endpoints_count", 3, violations);

  const gatewayHostRaw =
    typeof raw.gateway_host === "string"
      ? raw.gateway_host
      : raw.gateway_host !== undefined
        ? (violations.push("gateway_host must be a string"), "")
        : "";
  const plugHostRaw =
    typeof raw.plug_host === "string"
      ? raw.plug_host
      : raw.plug_host !== undefined
        ? (violations.push("plug_host must be a string"), "")
        : "";

  const gatewayHost = normalizeHost(gatewayHostRaw);
  const plugHost = normalizeHost(plugHostRaw);

  if (endpoints < 2)
    violations.push("probe.endpoints must contain at least 2 independent TCP/TLS targets");
  if (stuckThreshold < 2) violations.push("hysteresis.stuck_threshold must be >= 2");
  if (backupHoldDown < 10)
    violations.push(
      "hysteresis.backup_hold_down_mins must be >= 10 (avoid UniFi 600s SLA collision)",
    );
  if (cycleCooldown < 30)
    violations.push("hysteresis.cycle_cooldown_mins must be >= 30 (anti-boot-loop floor)");
  if (maxCycles < 1 || maxCycles > 6)
    violations.push("hysteresis.max_cycles_per_24h must be between 1 and 6");
  if (plugOff < 15 || plugOff > 120)
    violations.push("hysteresis.plug_off_seconds must be between 15 and 120");
  if (bootGrace < 120) violations.push("hysteresis.modem_boot_grace_secs must be >= 120");
  if (gatewayHost && plugHost && gatewayHost === plugHost) {
    violations.push("safety guard: plug_host matches gateway_host; never power-cycle the router");
  }

  return {
    valid: violations.length === 0,
    violations,
    checked_config: {
      stuck_threshold: stuckThreshold,
      backup_hold_down_mins: backupHoldDown,
      cycle_cooldown_mins: cycleCooldown,
      max_cycles_per_24h: maxCycles,
      plug_off_seconds: plugOff,
      modem_boot_grace_secs: bootGrace,
      endpoints_count: endpoints,
    },
  };
}
