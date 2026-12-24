# LinkMedic

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="web/public/hero-dark.webp">
  <img src="web/public/hero-light.webp" width="560" alt="A modem frozen in a block of ice with its green lights still on, cabled to a router that also shows green.">
</picture>

**Silent ISP-freeze watchdog, anti-boot-loop smart-plug auto-recovery, and timestamped ISP outage dossier generator.**

**[Live Interactive Demo & Chart Recorder → `linkmedic.iglustar.io`](https://linkmedic.iglustar.io)**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

---

## Why LinkMedic Exists

Bridge-mode cable and fiber modems can fail in a way that fools standard dual-WAN routers (including UniFi OS WAN SLA):

1. **Physical Ethernet carrier stays UP** — the WAN port stays green and the DHCP lease stays valid.
2. **ICMP ping and UDP DNS keep answering in ~14 ms** — router WAN SLA health checks stay 100% green.
3. **Every new TCP, TLS, HTTPS, and WireGuard connection silently black-holes.**
4. **Your Starlink or 5G backup never takes over** because the router believes primary WAN is healthy.

Rebooting the router makes things worse—it drops your local VPN/Tailscale management path while leaving the frozen modem untouched. Cutting power to the **modem** via a local smart plug drops physical Ethernet carrier in `< 1 s`, forcing immediate dual-WAN failover to backup while the modem cold-boots cleanly (~180 s).

LinkMedic automates detection, proves the freeze independently of router health checks, safely power-cycles the modem with hardware-grade anti-boot-loop guarantees, and compiles an A4 PDF / Markdown **ISP Escalation & Refund Dossier** so Tier-1 support cannot brush off the outage with *"our line test looks green."*

---

## Is It the Site, or Your Line?

When one address will not open, the question is which side is broken. LinkMedic answers it from both ends.

**From your side**, with the same binary as the watchdog. It never touches a smart plug:

```bash
go run github.com/eeschimosu/linkmedic/daemon/cmd/linkmedicd@main check example.com
```

```text
https://wrong.host.badssl.com/
It is the site. Your line opens other connections normally.

  ok    Name lookup  1 address in 83 ms.
  ok    Redirects    None.
  FAIL  Certificate  Certificate is valid for *.badssl.com, badssl.com, not wrong.host.badssl.com.
  FAIL  Answer       The connection stops at the certificate.
  ok    Your line    3 of 3 reference servers answer, names resolve.
```

Add `--json` or `--markdown` for other output, `--warn-days 30` to be warned earlier about certificates, and `--fail-on warn` for stricter exit codes (0 fine, 1 problem, 2 wrong usage).

**From outside**, on [linkmedic.iglustar.io/check](https://linkmedic.iglustar.io/check/): the same report from Cloudflare's network, with a link and an image you can share. Also as `GET /api/v1/check?url=example.com` and as the `check_site` MCP tool.

**A whole page of links**, on [linkmedic.iglustar.io/#links](https://linkmedic.iglustar.io/#links): paste HTML, Markdown or a list of addresses. It follows up to 10 links one redirect at a time, marks the broken ones and gives the address to use instead. The result copies as a Markdown table. [Watch it in 15 seconds](web/public/samples/demo.mp4).

**On a schedule**, as a GitHub Action:

```yaml
- uses: eeschimosu/linkmedic@main
  with:
    urls: |
      https://example.com/
    warn-days: "21"
    fail-on: warn
```

**In a README**, as a badge:

```markdown
[![Site check](https://linkmedic.iglustar.io/api/v1/badge.svg?url=example.com)](https://linkmedic.iglustar.io/check/?url=example.com)
```

---

## Architecture

```text
                     ┌──────────────────────────────────────────────┐
                     │          linkmedicd Watchdog Daemon          │
                     │     (Zero-dependency Go binary / Docker)     │
                     │                                              │
                     │  • Multi-endpoint TCP + TLS handshake probes │
                     │  • Read-only UniFi health & WAN SLA drift    │
                     │  • 6-invariant Anti-Boot-Loop Hysteresis FSM │
                     │  • Restart-safe cycles.json + outages.jsonl  │
                     │  • Prometheus /metrics + REST & SSE (:8742)  │
                     └───────┬──────────────────────────────┬───────┘
                             │                              │
                  Local LAN  │                              │ Local API / SSE
                             ▼                              ▼
           ┌────────────────────────────┐   ┌────────────────────────────────┐
           │     Smart Plug Drivers     │   │      Native Apple App          │
           │ • Shelly Gen2/3 (Local RPC │   │ • Swift 6 / SwiftUI            │
           │   + firmware toggle_after) │   │ • iOS + macOS Menu Bar HUD     │
           │ • Homey Pro (Local Flow)   │   │ • Two-step guarded manual cut  │
           │ • TP-Link / Matter bridge  │   │ • On-device CoreGraphics A4    │
           │ • Offline Mock Simulator   │   │   ISP Escalation Dossier PDF   │
           └────────────────────────────┘   └────────────────────────────────┘
```

---

## Six Non-Bypassable Anti-Boot-Loop Invariants

Most DIY cron scripts turn an upstream ISP area outage into an endless modem boot-loop. `linkmedicd` enforces six hard floors in [`daemon/internal/config/config.go`](daemon/internal/config/config.go) and [`daemon/internal/statemachine/fsm.go`](daemon/internal/statemachine/fsm.go), verified across a **10,000-tick randomized chaos property test** (`go test -race ./...`):

| Invariant | Default | Enforced Floor | What It Prevents |
|---|---|---|---|
| `stuck_threshold` | `3` consecutive failed ticks | `>= 2` | Transient packet blips or single-endpoint hiccups |
| `backup_hold_down_mins` | `15 min` | `>= 10 min` | Colliding with UniFi's 600 s WAN SLA hold-down during normal failovers |
| `cycle_cooldown_mins` | `120 min` | `>= 30 min` | Boot-looping the modem during an upstream ISP area outage |
| `max_cycles_per_24h` | `4` cycles | `1..6` | Repeated resets on a dead line; trips `CIRCUIT_OPEN` + recommends ISP escalation |
| **Pre-send unreachable guard** | Enabled | Always on | LAN/Tailscale dial errors (`PRE_SEND_UNREACHABLE`) never burn cooldown or 24h retry budget |
| **Gateway self-sabotage guard** | Enabled | Refuses startup | Accidentally targeting your router/gateway IP instead of the modem's smart plug |

Cycle timestamps are persisted atomically to `cycles.json` (with fallback to `outages.jsonl`), so restarting the daemon never clears cooldowns or the 24-hour circuit breaker.

---

## Supported Hardware

- **Smart Plugs (100% Local LAN — no cloud required):**
  - **Shelly Gen2 / Gen3** (`driver: "shelly"`): uses local RPC `Switch.Set` with firmware-enforced `toggle_after`, so the plug **always** restores power after 30 s even if the host crashes mid-cycle.
  - **Homey Pro** (`driver: "homey"`): triggers a native local flow (`OFF 30 s -> ON` executed inside Homey) or device capability toggle.
  - **TP-Link / Matter Local Bridge** (`driver: "tplink_matter"`): local HTTP bridge integration.
  - **Detect-Only / No Plug** (`driver: "mock"`, `armed: false`): run for 7 days with zero smart-plug hardware to log every router-lie freeze and scrape Prometheus `/metrics`.
- **Dual-WAN Gateways:**
  - **UniFi OS** (UCG Ultra, UDM Pro/SE, etc.): read-only API telemetry (`stat/health`) plus `rest/networkconf` **WAN SLA drift detection** (catches UniFi UI edits that silently clear `wan_sla`).
  - **OPNsense, pfSense, MikroTik, or any dual-WAN router** (works independently of router brand via multi-endpoint TCP/TLS egress probes).

---

## Safe 60-Second Quick Start (`--sim-mode --dry-run`)

LinkMedic defaults to `--dry-run=true` and `"armed": false`. No real smart plug is ever switched unless you explicitly configure a plug, set `"armed": true`, and pass `--dry-run=false`.

### 1. Run the Go Watchdog & Anti-Boot-Loop Proofs

```bash
cd daemon
go vet ./...
go test -race -v ./...
```

### 2. Start the Offline Hardware Simulator (Zero Real Hardware Touched)

```bash
cd daemon
go run ./cmd/linkmedicd --sim-mode --dry-run --listen 127.0.0.1:8742
```

In another terminal, inspect live status, inject a simulated silent bridge freeze, scrape Prometheus metrics, or export the ISP escalation dossier:

```bash
# Live FSM status + probe telemetry
curl -s http://127.0.0.1:8742/api/v1/status | jq

# Inject a silent freeze (carrier UP, DNS 14 ms, TCP 0/3)
curl -s -X POST http://127.0.0.1:8742/api/v1/sim/scenario \
  -H 'Content-Type: application/json' \
  -d '{"scenario":"silent_freeze"}' | jq

# Prometheus metrics (detect-only / Grafana ready)
curl -s http://127.0.0.1:8742/metrics

# Export timestamped ISP Escalation Dossier in Markdown
curl -s 'http://127.0.0.1:8742/api/v1/dossier?format=markdown'
```

### 3. Run via Docker (Tiny ~7 MB Distroless Image)

```bash
cd daemon
docker build -t linkmedicd:local .
docker run --rm -p 127.0.0.1:8742:8742 linkmedicd:local
```

### 4. Detect-Only Production Deployment (Start Here)

Copy [`daemon/config.example.json`](daemon/config.example.json) to `/etc/linkmedic/config.json`, keep `"dry_run": true` and `"armed": false`, and run with systemd ([`daemon/deploy/linkmedicd.service`](daemon/deploy/linkmedicd.service)) or CLI:

```bash
linkmedicd --config /etc/linkmedic/config.json --dry-run
```

For non-loopback LAN or Tailnet binds, set `LINKMEDIC_API_TOKEN` (startup refuses non-loopback binds without a bearer token outside `--sim-mode --dry-run`).

---

## Local Daemon HTTP API (`127.0.0.1:8742`)

| Endpoint | Auth | Description |
|---|---|---|
| `GET /healthz` | Public | Liveness probe (`{ ok, version }`) |
| `GET /metrics` | Bearer* | Prometheus metrics (`linkmedic_router_sla_lie_active`, `linkmedic_primary_tcp_healthy`, `linkmedic_primary_latency_ms`, `linkmedic_cycles_24h`, `linkmedic_cooldown_remaining_seconds`) |
| `GET /api/v1/status` | Bearer* | Current FSM state, WAN interfaces, TCP/TLS probe results, cooldown & 24h cycle count |
| `GET /api/v1/outages` | Bearer* | Chronological append-only `outages.jsonl` forensic ledger |
| `GET /api/v1/dossier` | Bearer* | Structured ISP Escalation & Refund Dossier (`?format=markdown` returns raw Markdown) |
| `POST /api/v1/cycle` | Bearer* | Guarded manual cycle (requires `{"confirm": true, "reason": "..."}`) |
| `POST /api/v1/arm` | Bearer* | Arm or disarm automatic cycling (`{"armed": true\|false}`) |
| `GET /api/v1/events` | Bearer* | Server-Sent Events (SSE) live telemetry stream |
| `POST /api/v1/sim/scenario` | Bearer* | Registered **only** under `--sim-mode` (`404` in production) |

*\*Bearer auth uses constant-time comparison when `LINKMEDIC_API_TOKEN` is set; cross-origin browser requests from non-loopback origins receive `403 Forbidden`.*

---

## Native Apple App (Swift 6 / SwiftUI — iOS & macOS Menu Bar)

The [`apple/`](apple/) workspace contains a native universal SwiftUI app with Light Mode default + Light/Dark/System picker, live daemon sync, two-step guarded manual power-cycle confirmation, an offline hardware simulator, and on-device CoreGraphics A4 PDF export.

```bash
# Run Swift 6 core & CoreGraphics PDF generation tests
cd apple/LinkMedicKit && swift test

# Build macOS Menu Bar + Dashboard app
cd .. && xcodebuild -project LinkMedic.xcodeproj -scheme LinkMedic-macOS -destination 'platform=macOS' build CODE_SIGNING_ALLOWED=NO

# Build iOS Simulator target
xcodebuild -project LinkMedic.xcodeproj -scheme LinkMedic-iOS -destination 'generic/platform=iOS Simulator' build CODE_SIGNING_ALLOWED=NO
```

---

## Repository Structure

| Path | Description | Stack |
|---|---|---|
| [`daemon/`](daemon/) | Watchdog daemon, multi-endpoint TCP/TLS prober, UniFi reader, smart-plug drivers, anti-boot-loop FSM, simulator, Prometheus `/metrics`, REST + SSE API | Go (zero external dependencies), Docker, systemd |
| [`apple/`](apple/) | Universal iOS & macOS Menu Bar app + `LinkMedicKit` CoreGraphics ISP Escalation PDF generator | Swift 6, SwiftUI, PDFKit |
| [`web/`](web/) | Interactive chart-recorder site (Light-by-default + Dark toggle), OpenAPI 3.1 (`/openapi.json`), WebMCP, and read-only Streamable HTTP MCP Worker (`/mcp`) | Astro 5, React 19, Tailwind v4, Cloudflare Workers |
| [`packaging/`](packaging/) | Draft Homebrew formula, not published yet | Ruby |
| [`docs/`](docs/) | [Architecture](docs/ARCHITECTURE.md), [Brand & Icon Spec](docs/BRAND-AND-ICON.md), [Domain & Cloudflare Routing](docs/DOMAIN-AND-CF.md), [GTM & App Store Plan](docs/GTM-AND-APPSTORE.md), [Launch Pack](docs/LAUNCH_PACK.md), [QA Reviews](docs/QA-HUMAN-ROLE-REVIEWS.md) | Markdown |

---

## Security, Contributing & License

- **Security & hardware-safety policy:** see [SECURITY.md](SECURITY.md).
- **Contributing & adding new smart-plug drivers:** see [CONTRIBUTING.md](CONTRIBUTING.md).
- **License:** [MIT](LICENSE).
