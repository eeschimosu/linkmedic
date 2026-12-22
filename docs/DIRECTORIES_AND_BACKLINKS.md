# LinkMedic — Directories, Community Launches & Backlinks Dossier

**Status:** Draft submission copy only — ready for human review and manual posting. Nothing has been submitted externally.
**Canonical URL:** `https://linkmedic.iglustar.io`
**GitHub Repository (MIT):** `https://github.com/eeschimosu/linkmedic`
**Privacy Policy:** `https://linkmedic.iglustar.io/privacy`

---

## 1. Show HN (`news.ycombinator.com/submit`)

**Title (`75 chars`):**
```text
Show HN: LinkMedic – Catch silent ISP modem freezes that fool dual-WAN routers
```

**URL:**
```text
https://linkmedic.iglustar.io
```

**First Comment (Author Postmortem):**
```text
Hi HN — I built LinkMedic after a frustrating December dual-WAN incident that turned out to be a subtle failure mode in bridge-mode cable/fiber modems.

Our primary bridge-mode modem kept Ethernet carrier UP and kept answering ICMP pings and UDP DNS probes (1.1.1.1 / 8.8.8.8) in ~14 ms with 0% loss — while silently black-holing every new TCP, TLS, HTTPS, and WireGuard connection. Because router WAN SLA monitors (like UniFi OS WAN SLA) rely on ICMP/DNS, the router marked WAN1 100% healthy for 43 minutes while Starlink backup sat idle.

Rebooting the router makes things worse (it drops your VPN/Tailscale management path and leaves the frozen modem untouched). Cutting power to the *modem* via a local smart plug drops physical carrier in <1 s, forcing immediate dual-WAN failover while the modem cold-boots (~180 s).

LinkMedic has three pieces, all MIT-licensed and 100% local-first:

1. `linkmedicd` (zero-dependency Go binary, ~7 MB distroless Docker image):
   - Probes fresh TCP + TLS handshakes against 3 independent endpoints (1.1.1.1:443, 8.8.8.8:443, 9.9.9.9:443) so it catches L4/L7 forwarding-plane freezes while L1/DNS look fine.
   - Optional read-only UniFi reader that also catches `rest/networkconf` `wan_sla` drift.
   - 6 non-bypassable anti-boot-loop invariants (config-validated + tested across 10,000 randomized chaos ticks): >=2 consecutive failed ticks, >=10 min backup hold-down, >=30 min (default 120 min) cooldown persisted atomically in `cycles.json` across restarts, 1–6 cycles/24h circuit breaker, pre-send dial-error budget preservation, and a gateway host lock so it refuses to start if the plug host matches the router.
   - Local smart-plug drivers with hardware restore timers: Shelly Gen2/3 (`Switch.Set` + firmware `toggle_after`), Homey Pro local flow, and TP-Link/Matter bridge — plus a 7-day detect-only mode with Prometheus `/metrics` and zero plug hardware.

2. Native Swift 6 / SwiftUI app (iOS + macOS Menu Bar):
   - Live heartbeat chart, two-step guarded manual power-cycle, built-in offline hardware simulator, and on-device CoreGraphics A4 PDF export ("ISP Escalation & Refund Dossier") with UTC timestamps and carrier-UP vs TCP-dead proof.

3. Interactive web demo (https://linkmedic.iglustar.io) with a scrubbable freeze chart recorder, OpenAPI 3.1 (`/openapi.json`), and a read-only Streamable HTTP MCP simulator (`/mcp`).

Safe local dry-run test in 30 seconds (touches zero hardware):
  git clone https://github.com/eeschimosu/linkmedic
  cd linkmedic/daemon && go test -race ./... && go run ./cmd/linkmedicd --sim-mode --dry-run

Repo: https://github.com/eeschimosu/linkmedic
Would love feedback from dual-WAN / UniFi / OPNsense folks on other bridge-mode failure modes or local smart-plug drivers worth adding.
```

---

## 2. Product Hunt

- **Name:** `LinkMedic`
- **Tagline (`57 / 60 chars`):** `Catch silent ISP modem freezes before your router notices`
- **Website:** `https://linkmedic.iglustar.io`
- **Repository:** `https://github.com/eeschimosu/linkmedic`
- **Topics:** `Open Source`, `Developer Tools`, `Mac`, `iOS`, `Networking`
- **Pricing:** `Free / Open Source (MIT)`

**Short Description (`246 / 260 chars`):**
```text
Open-source Go watchdog daemon and native SwiftUI iOS/macOS app that detects silent bridge-mode ISP freezes (carrier UP, DNS green, TCP dead), safely power-cycles your modem with anti-boot-loop math, and exports A4 ISP escalation PDFs—100% local.
```

**Maker First Comment:**
```text
Built this after watching a bridge-mode cable modem stay "green" on UniFi WAN SLA for 43 minutes while silently dropping every TCP/TLS connection (and leaving Starlink standby unused).

LinkMedic runs 100% on your own network—no cloud account, no telemetry:
• Zero-dependency Go watchdog (`linkmedicd`) with multi-endpoint TCP+TLS probes & Prometheus `/metrics`
• 6 hard anti-boot-loop invariants persisted across restarts so an area ISP outage never boot-loops your modem
• Hardware-safe smart-plug recovery (Shelly Gen2/3 `toggle_after`, Homey Pro flows, TP-Link/Matter) + 7-day detect-only mode
• Native Swift 6 iOS + macOS Menu Bar app with an on-device CoreGraphics A4 ISP Escalation & Refund Dossier PDF

You can scrub a real silent-freeze trace right on https://linkmedic.iglustar.io or run `linkmedicd --sim-mode --dry-run` locally in 30 seconds.
```

---

## 3. AlternativeTo

- **App Name:** `LinkMedic`
- **Website:** `https://linkmedic.iglustar.io`
- **Source Code:** `https://github.com/eeschimosu/linkmedic`
- **License:** `Open Source (MIT)`
- **Platforms:** `Linux`, `Docker`, `macOS`, `iPhone`, `iPad`, `Self-Hosted`
- **Categories:** `Network Monitoring`, `Uptime Monitoring`, `Home Automation Utilities`
- **Alternatives to:** `Uptime Kuma`, `SmokePing`, `UniFi WAN SLA`, `PingPlotter` (complementary for silent bridge-modem recovery)

**Description:**
```text
LinkMedic is an open-source, local-first watchdog daemon (Go) and native Apple app (Swift 6 / SwiftUI for iOS and macOS Menu Bar) designed specifically for silent bridge-mode ISP modem freezes—when Ethernet carrier stays UP and ICMP/DNS pings keep answering, yet all new TCP, TLS, HTTPS, and WireGuard connections black-hole.

It probes fresh TCP/TLS handshakes across three independent endpoints, checks UniFi WAN SLA drift, triggers local smart-plug power cycles (Shelly Gen2/3 with firmware toggle_after, Homey Pro flows, TP-Link/Matter) under six non-bypassable anti-boot-loop invariants, exposes Prometheus /metrics, and generates on-device A4 PDF ISP escalation dossiers.
```

---

## 4. Reddit — `r/homelab`

**Title:**
```text
I built an open-source Go watchdog + SwiftUI menu bar app to catch silent bridge-modem freezes (carrier UP, DNS green, TCP dead) without boot-looping
```

**Body:**
```markdown
If you run a cable or fiber modem in bridge mode in front of UniFi / OPNsense / pfSense with a Starlink or 5G backup, you might have hit the worst kind of outage:

- WAN Ethernet link stays **UP**
- ICMP ping and UDP DNS keep answering in ~14 ms (0% loss)
- Every new **TCP / TLS / WireGuard** session silently black-holes
- Router WAN SLA stays 100% green, so failover never fires

I got tired of fragile bash cron scripts (which can easily boot-loop a modem during a real upstream ISP outage) and built **LinkMedic** (MIT-licensed, 100% local, zero cloud).

### What's in the repo
- **Zero-dependency Go daemon (`linkmedicd`)**: ~7 MB distroless Docker image or systemd unit (`MemoryMax=64M`). Probes 3 independent TCP+TLS endpoints (`1.1.1.1:443`, `8.8.8.8:443`, `9.9.9.9:443`) + optional read-only UniFi health & `wan_sla` drift detection.
- **6 hard anti-boot-loop invariants** (property-tested across 10,000 chaos ticks and persisted in `cycles.json` across restarts):
  1. `stuck_threshold >= 2` (default 3)
  2. `backup_hold_down_mins >= 10` (default 15, avoids UniFi 600 s SLA collisions)
  3. `cycle_cooldown_mins >= 30` (default 120)
  4. `max_cycles_per_24h` 1..6 (default 4, trips `CIRCUIT_OPEN`)
  5. Pre-send LAN/Tailscale dial errors to the plug never burn your 24h retry budget
  6. Refuses to start if `plug.base_url` matches `unifi.base_url` (no router self-sabotage)
- **Hardware-safe local smart-plug drivers**: Shelly Gen2/3 (`Switch.Set` with firmware `toggle_after` so power always restores even if the host dies), Homey Pro local flow, TP-Link/Matter bridge — OR run **7 days detect-only** (`--dry-run`, `driver: "mock"`) and scrape Prometheus `/metrics`.
- **Native Swift 6 iOS + macOS Menu Bar app**: live heartbeat chart, two-step guarded power cycle, offline hardware simulator, and one-tap CoreGraphics **A4 ISP Escalation PDF** with UTC carrier-UP vs TCP-dead proof.

Interactive demo & chart recorder: https://linkmedic.iglustar.io
GitHub (MIT): https://github.com/eeschimosu/linkmedic

Happy to take PRs or issue requests for other local smart-plug drivers or gateway readers!
```

---

## 5. Reddit — `r/networking`

**Title:**
```text
Catching L4/L7 silent bridge-modem forwarding freezes when L1 carrier & ICMP/DNS SLA probes stay green (open-source Go daemon)
```

**Body:**
```markdown
Sharing a small open-source diagnostic/recovery daemon I built after debugging repeated silent forwarding-plane freezes on a DOCSIS 3.1 modem in bridge mode behind a dual-WAN gateway (cable primary + Starlink standby).

### Failure signature
- Physical WAN interface stayed UP with a valid DHCP lease
- Router WAN SLA probes (ICMP + UDP DNS to 1.1.1.1 / 8.8.8.8) stayed green at ~14 ms, 0% loss
- All new outbound TCP SYN / TLS handshakes and WireGuard handshakes black-holed
- Because L1 and ICMP/DNS never failed, dual-WAN failover never triggered until the modem was power-cycled (dropping carrier and forcing immediate failover in ~2 s)

### Approach (`linkmedicd`, Go / MIT)
Instead of relying on ICMP/DNS, `linkmedicd` establishes fresh TCP+TLS handshakes against three independent endpoints (`1.1.1.1:443`, `8.8.8.8:443`, `9.9.9.9:443`) and correlates them with router WAN state (optional read-only UniFi API reader that also watches for UI edits clearing `wan_sla`).

To avoid turning an upstream area outage into a modem boot-loop, the state machine enforces hard floors in config validation (and persists cycle timestamps atomically across daemon restarts):
- `stuck_threshold >= 2` (default 3)
- `backup_hold_down_mins >= 10` (default 15)
- `cycle_cooldown_mins >= 30` (default 120)
- `max_cycles_per_24h` capped 1..6 (default 4 -> `CIRCUIT_OPEN` + ISP escalation dossier)
- Pre-send dial errors (`PRE_SEND_UNREACHABLE`) preserve retry budget; ambiguous post-send disconnects conservatively count
- Startup validation rejects any config where the smart-plug host matches the gateway host

It supports detect-only mode with Prometheus `/metrics` (`linkmedic_router_sla_lie_active`, `linkmedic_primary_tcp_healthy`, etc.) and Markdown/JSON/PDF outage evidence export if you just want clean timestamped logs for ISP escalation without automated power-cycling.

Interactive trace & docs: https://linkmedic.iglustar.io
Source (MIT): https://github.com/eeschimosu/linkmedic
```

---

## 6. MacUpdate

- **App Name:** `LinkMedic`
- **Version:** `1.0.0`
- **License:** `Open Source (MIT)`
- **Price:** `Free`
- **System Requirements:** `macOS 15.0 or later (Apple Silicon & Intel)`
- **Homepage / Download URL:** `https://linkmedic.iglustar.io`
- **Source URL:** `https://github.com/eeschimosu/linkmedic`

**Short Summary (`142 chars`):**
```text
Native macOS menu bar watchdog for silent ISP modem freezes, guarded smart-plug auto-recovery, and one-tap A4 ISP escalation PDF dossiers.
```

**Full Description:**
```text
LinkMedic is a native Swift 6 macOS menu bar utility and dashboard built to catch silent bridge-mode cable and fiber modem freezes—when your router claims WAN is online because Ethernet carrier and DNS pings remain green, even though every new TCP/HTTPS connection is dead.

Features:
• Live Menu Bar HUD showing primary latency, backup failover state, and instant FREEZE alerts
• Two-step guarded smart-plug power-cycle confirmation (never triggers a live relay in one click)
• Built-in Offline Hardware Simulator to test freeze detection and recovery safely with zero extra hardware
• On-device CoreGraphics A4 PDF generator for timestamped ISP Escalation & Refund Dossiers
• Pairs locally over LAN or Tailnet with the open-source linkmedicd Go watchdog daemon (Shelly Gen2/3, Homey Pro, TP-Link/Matter, UniFi WAN SLA drift detection)
• 100% local-first: zero cloud accounts, zero telemetry, Light Mode default with Light/Dark/System support
```

---

## 7. SaaSHub

- **Product Name:** `LinkMedic`
- **URL:** `https://linkmedic.iglustar.io`
- **GitHub:** `https://github.com/eeschimosu/linkmedic`
- **Category:** `Network Monitoring` / `Self-Hosted Uptime & Failover Tools`
- **Pricing Model:** `Free / Open Source (MIT)`
- **One-Liner:** `Local-first ISP silent-freeze watchdog, anti-boot-loop smart-plug auto-recovery, and A4 ISP outage PDF dossier generator.`
- **Key Features:**
  - Multi-endpoint TCP + TLS handshake freeze detection (independent of ICMP/DNS)
  - Six config-enforced anti-boot-loop invariants persisted across restarts
  - Hardware-safe local smart-plug recovery (Shelly Gen2/3 `toggle_after`, Homey Pro, TP-Link/Matter)
  - Read-only UniFi WAN SLA drift detector + Prometheus `/metrics` endpoint
  - Native Swift 6 iOS & macOS Menu Bar app with on-device CoreGraphics A4 PDF export

---

## 8. Draft PR Entry for `awesome-selfhosted` (`github.com/awesome-selfhosted/awesome-selfhosted`)

**Target Section:** `Monitoring` (or `Software -> Monitoring`) in `software/linkmedic.yml` (per `awesome-selfhosted-data` schema) / `README.md` entry:

**Markdown Entry Draft:**
```markdown
- [LinkMedic](https://linkmedic.iglustar.io) - Silent bridge-mode ISP freeze watchdog daemon with multi-endpoint TCP/TLS probing, anti-boot-loop smart-plug auto-recovery (Shelly, Homey, Matter), Prometheus metrics, and ISP outage dossier generation. ([Source Code](https://github.com/eeschimosu/linkmedic)) `MIT` `Go`
```

**`awesome-selfhosted-data` YAML Draft (`software/linkmedic.yml`):**
```yaml
name: LinkMedic
website_url: https://linkmedic.iglustar.io
source_code_url: https://github.com/eeschimosu/linkmedic
description: Silent bridge-mode ISP freeze watchdog daemon with multi-endpoint TCP/TLS probing, anti-boot-loop smart-plug recovery, Prometheus metrics, and ISP outage dossier export.
licenses:
  - MIT
platforms:
  - Go
  - Docker
tags:
  - Monitoring
```

**Draft PR Checklist (Verify Before Opening PR):**
- [ ] Repo meets `awesome-selfhosted` inclusion threshold (public repo maturity, active README, tagged GitHub release e.g. `v0.2.0` + Docker image/build instructions).
- [ ] Alphabetical placement checked in `awesome-selfhosted-data`.
- [ ] Description stays under 250 characters, neutral tone, no superlatives or marketing fluff.
