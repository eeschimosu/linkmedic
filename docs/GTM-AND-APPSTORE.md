# LinkMedic Go-to-Market & App Store Launch Plan

**Status:** Open-source release plan. App Store distribution is currently in private TestFlight beta.

## 1. Target Segments (Pain-First)

1. **Dual-WAN Remote Workers & Founders** — Run cable/fiber + Starlink or 5G backup (UniFi UCG Ultra, UDM SE, OPNsense, pfSense) and lose Zoom calls when bridge-mode modems freeze silently while pings stay green.
2. **UniFi / Homey / Home Assistant Homelabbers** — Already own a Shelly Plug S, Fibaro Z-Wave plug, or Homey Pro; want a zero-bloat Go daemon with proven anti-boot-loop math instead of fragile bash cron scripts.
3. **Frustrated ISP Subscribers Demanding Hardware Swaps & Bill Credits** — Need clean, courtroom-grade timestamped evidence (carrier-up vs TCP-dead logs, modem MAC/model, post-bridge proof) that Tier-1 ISP support cannot brush off with "our line test looks green."

## 2. Packaging & Pricing Strategy

- **Open-Source Go Daemon (`linkmedicd`) — Free & Open Source (MIT)**
  - Single static binary (< 8 MB), Docker image, systemd unit, Homebrew formula.
  - Builds developer trust, GitHub stars, UniFi/r/homelab/r/Homey organic discovery.
- **LinkMedic Apple App (iOS + macOS Menu Bar) — One-Time Pro Unlock (€19) or €19/yr Family/Multi-Site**
  - Free tier: Live local daemon telemetry, 7-day outage log, dry-run simulator.
  - Pro unlock: Unlimited multi-site monitoring (Home + Office), one-tap guarded manual power-cycle, full-history ISP Escalation & Refund Dossier PDF export with carrier/SLA proof tables, push alerts, macOS menu bar live pulse.

## 3. Distribution Channels (Zero-Spend First Wave)

1. **Show HN + r/Ubiquiti + r/homelab + r/Homey + r/Starlink:** Lead with the real forensic postmortem ("Why UniFi WAN SLA stayed green for 43 minutes while our Telenet bridge modem dropped every TCP packet — and the Go watchdog + SwiftUI app we built to fix it").
2. **Belgian & EU ISP Communities (r/belgium, Userbase.be, Tweakers.net):** The Telenet `F@ST3896LG-TN`, Proximus, Ziggo, and Vodafone bridge-freeze crowd immediately recognizes this exact symptom.
3. **Product Hunt & Apple Featured Pitch:** Highlight native Swift 6 / SwiftUI craft, zero Electron bloat, local-first privacy (no cloud account required).

## 4. App Store Connect Readiness Checklist (Staged)

- **Bundle ID (proposed):** `be.ichim.linkmedic` (Universal iOS + macOS)
- **Category:** Utilities (Primary) / Productivity (Secondary)
- **Privacy Nutrition Label:** Data Not Collected (100% local LAN / Tailscale communication; zero third-party analytics SDKs).
- **App Review Demo Mode:** Ships with built-in **Offline Hardware Simulator** toggle right in the app so Apple Review can trigger a realistic silent bridge-modem freeze, watch Starlink failover, execute a guarded smart-plug recovery cycle, and export a real ISP Escalation PDF without owning a UniFi router or Shelly plug!
- **Signing / Team:** Configured via local Xcode signing settings (`DEVELOPMENT_TEAM` excluded from tracked project files).
