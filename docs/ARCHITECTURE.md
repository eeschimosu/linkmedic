# LinkMedic Architecture & State Machine Specification

**Version:** 1.0 (Day-1 Architecture)
**Origin:** Proven live during the December 2026 Telenet `F@ST3896LG-TN` bridge-mode silent-freeze incidents on a UniFi Cloud Gateway Ultra (`eth3` Telenet primary, `eth4` Starlink backup) with Homey Pro + Fibaro smart-plug recovery.

## 1. The Problem: Silent Bridge-Mode Freezes

Consumer and SMB cable/fiber modems in bridge mode frequently suffer a specific failure mode that fools standard router health checks:

1. **Physical Ethernet carrier stays UP** (`eth3` stays green, DHCP lease stays valid).
2. **Existing ICMP / UDP sessions and even DNS probes keep passing** (`1.1.1.1` / `8.8.8.8` respond `0/5` loss at `13-22 ms`).
3. **Every new TCP / TLS / HTTPS / WireGuard connection silently black-holes.**
4. **Router WAN SLA never triggers failover** (for example, UniFi OS WAN SLA only supports ICMP and DNS probes, never TCP/HTTPS), leaving the home or office offline even when Starlink or 5G backup is completely healthy.

Manual gateway reboots make it worse: rebooting the router drops Tailscale/VPN management tunnels while leaving the frozen modem untouched. Cutting power to the modem via a local smart plug drops `eth3` carrier in `< 1 s`, forcing instant failover to the backup WAN in `~2 s` while the modem cold-boots (`~180 s`).

## 2. System Topology

```
                     ┌──────────────────────────────────────────┐
                     │        LinkMedic Watchdog Daemon         │
                     │       (Go binary / Docker / systemd)     │
                     │                                          │
                     │  • Multi-endpoint TCP+TLS egress probes  │
                     │  • Primary vs Backup WAN state reader    │
                     │  • Anti-boot-loop Hysteresis FSM         │
                     │  • Append-only outages.jsonl ledger      │
                     │  • Local REST + SSE API (:8742)          │
                     └──────┬─────────────────────┬─────────────┘
                            │                     │
              LAN / Tailnet │                     │ Local API + SSE
                            ▼                     ▼
          ┌───────────────────────────┐   ┌───────────────────────────┐
          │   Smart Plug Drivers      │   │  Native Apple Apps        │
          │  • Homey Pro (Flow/Dev)   │   │  • iOS / iPadOS (SwiftUI) │
          │  • Shelly Gen2/3 Local    │   │  • macOS Menu Bar App     │
          │  • TP-Link Kasa / Matter  │   │  • CoreGraphics PDF       │
          │  • Offline Mock Simulator │   │    ISP Escalation Dossier │
          └───────────────────────────┘   └───────────────────────────┘
```

## 3. Anti-Boot-Loop State Machine Invariants

LinkMedic enforces **six hard safety invariants** in `daemon/internal/statemachine/fsm.go`:

| Invariant | Default | Floor | Purpose |
|---|---|---|---|
| `StuckThreshold` | 3 consecutive failed ticks (~3.5 min) | >= 2 | Eliminates transient micro-drops and single-endpoint blips |
| `BackupHoldDown` | 15 min | >= 10 min | Never collides with UniFi 600 s WAN SLA hold-down during benign DNS failovers |
| `CycleCooldown` | 120 min (2 h) | >= 30 min | Guarantees a modem is never boot-looped during an upstream ISP area outage |
| `MaxCyclesPer24h` | 4 cycles | 1..6 | Hard circuit breaker stops cycling and flags `ESCALATE_ISP` when line is genuinely dead |
| `PreSendFailureGuard` | Enabled | Always on | Pre-send TCP/TLS connect errors to the smart plug (`UNREACHABLE`) do **not** burn cooldown or 24h retry budget |
| `DryRun / ArmGate` | Configurable | Explicit arm | `--dry-run` and manual-cycle confirmation prevent accidental live relay cuts |

### States
- `HEALTHY`: Primary WAN passes multi-endpoint TCP+TLS probes.
- `DEGRADED`: 1..(StuckThreshold-1) consecutive probe failures while link carrier is still UP.
- `SILENT_FREEZE`: >= StuckThreshold consecutive TCP/TLS failures while carrier/DNS remain UP (or primary dead while backup is healthy).
- `CYCLING_PLUG`: Smart plug OFF (default 30 s) -> ON initiated; router carrier drops and fails over to backup WAN.
- `RECOVERING`: Modem booting (grace window default 240 s) while backup WAN holds traffic.
- `COOLDOWN_LOCKED`: Modem recovered or cycle completed; automatic cycles locked until `CycleCooldown` elapses.
- `CIRCUIT_OPEN`: `MaxCyclesPer24h` reached; automatic cycling suspended, ISP Escalation Dossier recommended.

## 4. Local Daemon API (`127.0.0.1:8742` or Tailnet bind)

- `GET /api/v1/status` — Current FSM state, WAN interfaces (primary + backup), probe telemetry, cooldown remaining, 24h cycle counter, armed/dry-run flags.
- `GET /api/v1/outages` — Chronological outage & recovery ledger (`outages.jsonl`).
- `POST /api/v1/cycle` — Guarded manual cycle (requires `{"confirm": true, "reason": "..."}`; respects minimum hardware off-time and dry-run flag).
- `POST /api/v1/sim/scenario` — Available only when started with `--sim-mode`: injects `silent_freeze`, `restore_primary`, `upstream_area_outage`, `plug_unreachable`, or `wan_flap`.
- `GET /api/v1/dossier` — Structured ISP Escalation & Refund Dossier payload (JSON/Markdown) ready for PDF rendering.
- `GET /api/v1/events` — Server-Sent Events (SSE) live telemetry stream for Apple clients.

## 5. Security & Guardrails

- Daemon binds to loopback (`127.0.0.1:8742`) by default; LAN/Tailnet exposure requires explicit bearer token (`LINKMEDIC_API_TOKEN`).
- Secrets (Homey API key, UniFi read-only API key, Shelly password) are read from `0600` files or environment variables, never logged or returned by the API.
- **Never** power-cycles the router/gateway or the smart-plug hub itself — config validator rejects targets whose IP matches the gateway or plug controller.
