# LinkMedic — App Store Connect Launch Pack (iOS & macOS)

**App Store Connect App ID:** `6850350380` (iOS) / `be.ichim.linkmedic.mac` (macOS)
**Bundle IDs:** `be.ichim.linkmedic` (iOS & iPadOS), `be.ichim.linkmedic.mac` (macOS)
**Version:** `1.0.0` (Build `2`) · **License:** MIT Open Source
**Status:** Ready for App Store Connect metadata paste and Xcode Archive upload (no automated upload performed).

---

## 1. App Store Connect Metadata (Ready to Paste)

| Field | Value | Length / Limit |
|---|---|---|
| **App Name** | `LinkMedic` | 9 / 30 chars |
| **Subtitle** | `Silent ISP Freeze & WAN Guard` | 29 / 30 chars |
| **Primary Category** | `Utilities` | — |
| **Secondary Category** | `Developer Tools` (or `Productivity`) | — |
| **Content Rights** | Does not contain third-party rights-managed content | — |
| **Age Rating** | `4+` (All answers: None) | — |
| **Copyright** | `© 2026 LinkMedic Contributors` | — |
| **Support URL** | `https://linkmedic.iglustar.io` | — |
| **Marketing URL** | `https://linkmedic.iglustar.io` | — |
| **Privacy Policy URL** | `https://linkmedic.iglustar.io/privacy` | Live `HTTP 200` |
| **Export Compliance** | `ITSAppUsesNonExemptEncryption = NO` (standard HTTPS/TLS only; declared in both targets) | — |

### Promotional Text (`161 / 170 chars`)

```text
Detect silent bridge-mode modem freezes while Ethernet and DNS stay green. Guarded smart-plug recovery and one-tap A4 ISP escalation PDFs—100% local, zero cloud.
```

### Keywords (`99 / 100 chars` — iOS & macOS)

```text
unifi,starlink,modem,failover,outage,watchdog,shelly,homey,router,homelab,downtime,tcp,tls,pdf,ping
```

### App Description (iOS & macOS)

```text
Bridge-mode cable and fiber modems can freeze in a way that fools dual-WAN routers: physical Ethernet carrier stays UP and ICMP/DNS health checks stay green at 15 ms, while every new TCP, TLS, HTTPS, and WireGuard connection silently black-holes. Your Starlink or 5G backup never kicks in because your router still believes primary WAN is healthy.

LinkMedic exposes silent ISP freezes independently of router health checks, monitors guarded smart-plug auto-recovery without boot-loops, and renders a timestamped A4 ISP Escalation & Refund Dossier PDF right on your device.

BUILT-IN OFFLINE HARDWARE SIMULATOR
Try every feature immediately with zero external hardware. Rehearse a silent bridge-mode freeze, watch TCP/TLS probes fail while carrier and DNS stay green, test the two-step guarded smart-plug recovery confirmation in Dry-Run mode, and export a real CoreGraphics A4 PDF dossier offline.

INDEPENDENT MULTI-ENDPOINT WAN VERIFICATION
• Pairs with the open-source linkmedicd watchdog daemon (which probes fresh TCP + TLS handshakes across 1.1.1.1:443, 8.8.8.8:443, and 9.9.9.9:443 and checks UniFi WAN SLA drift)
• Displays primary WAN vs hot-standby backup (Starlink, 5G, LTE) with live latency waveforms and real-time polling
• Native macOS Menu Bar HUD displays live latency, CHECK 1/3 warnings, FREEZE alerts, and two-step guarded power-cycle controls

ANTI-BOOT-LOOP SAFETY INVARIANTS (ENFORCED BY LINKMEDICD & DISPLAYED IN-APP)
• Minimum 2+ consecutive failed ticks (default 3) before confirming a freeze
• Minimum 10+ minute backup hold-down (default 15 min) to avoid router SLA collisions
• Minimum 30+ minute cycle cooldown (default 120 min) persisted atomically across daemon restarts
• Hard 24-hour circuit breaker (1–6 cycles, default 4) halts cycling during upstream area outages
• Dry-Run safety lock enabled by default; two-step confirmation required for manual cycles
• Gateway host lock prevents targeting your router instead of the modem smart plug

ONE-TAP ISP ESCALATION & REFUND DOSSIER PDF
• Renders a paginated A4 vector PDF locally on-device with CoreGraphics
• Clearly watermarks simulator rehearsals as SIMULATED SAMPLE so sample data is never confused with live evidence
• Includes editable account reference and monthly fee, UTC timestamps, carrier-UP + DNS-green proof, downtime totals, and illustrative pro-rata SLA estimate
• Share directly via the system Share sheet to ISP support tickets or telecom ombudsman escalations

100% LOCAL-FIRST & OPEN SOURCE (MIT)
• Zero cloud accounts, zero subscriptions required, zero analytics or ad SDKs
• Pairs over your LAN or Tailnet with the open-source Go watchdog daemon (linkmedicd), supporting Shelly Gen2/3 (with hardware toggle_after), Homey Pro local flows, and TP-Link / Matter bridges
• Light Mode by default with Light, Dark, and System appearance choices
```

### What's New in Version 1.0.0

```text
Initial release of LinkMedic for iOS and macOS:
• Live dual-WAN heartbeat waveform and independent 3-endpoint TCP/TLS freeze verification
• Native macOS Menu Bar HUD with two-step guarded power-cycle confirmation
• Built-in Offline Hardware Simulator for safe dry-run rehearsals without extra hardware
• On-device CoreGraphics A4 ISP Escalation & Refund Dossier PDF preview and sharing
• Light Mode default with Light, Dark, and System appearance selection
```

---

## 2. App Privacy Questionnaire (App Store Connect)

| Question | Answer |
|---|---|
| **Do you or your third-party partners collect data from this app?** | **No, we do not collect data from this app.** |
| **App Store Privacy Nutrition Label** | **Data Not Collected** |
| **Tracking (`NSPrivacyTracking`)** | `false` — zero tracking domains, zero advertising identifiers, zero third-party SDKs |
| **Required Reason API (`PrivacyInfo.xcprivacy`)** | `NSPrivacyAccessedAPICategoryUserDefaults` with reason `CA92.1` (stores appearance mode and local `HardwareProfile` on-device; optional daemon bearer token stored in Apple Keychain) |
| **Local Network Permission (`NSLocalNetworkUsageDescription`)** | Declared on iOS: connects exclusively to the user-configured local `linkmedicd` daemon on LAN/Tailnet |

---

## 3. App Review Notes (Paste into App Store Connect → App Review Information)

**Sign-In Required:** `No` (no account or login exists).

```text
LinkMedic is a 100% local-first companion app for the open-source linkmedicd watchdog daemon, and ships with a complete Offline Hardware Simulator enabled by default so App Review can test every screen and action without owning a dual-WAN router, smart plug, or local server.

How to test on iOS (zero external hardware required):
1. Launch LinkMedic. The app opens on the "Pulse" tab in Light Mode showing a healthy primary WAN ("Primary WAN Verified", 3/3 TLS probes passing) and backup standby ("Starlink (eth4)").
2. Scroll down to the "Offline Hardware Simulator" card ("Zero real plug calls") and tap "Inject Freeze" three times:
   - After 1–2 taps, status transitions to "Probe Failure Detected".
   - On the 3rd tap, status transitions to "Silent Bridge Freeze" with "Link UP · TCP Dead", red waveform drop, and 0/3 TLS timeouts while Ethernet carrier and DNS remain UP.
3. Tap "Manual Guarded Power Cycle" to inspect the two-step Dry-Run confirmation sheet ("[DRY-RUN MODE] No real relay will switch..."). Confirming switches the active route to backup standby safely offline.
4. Tap "Complete Recovery" to record the simulated outage to the incident ledger.
5. Open the "Outages" tab to inspect the forensic timeline and downtime totals.
6. Open the "Dossier" tab to view the live on-device CoreGraphics A4 PDF preview ("Rendered A4 PDF Preview"). Tap "Refresh PDF" or "Share PDF" to verify native PDF generation and sharing.
7. Open the "Hardware" tab to verify Light/Dark/System appearance switching, safety-floor steppers, and "Run Safe Dry-Run Relay Check".

How to test on macOS:
1. Launch LinkMedic. Both the main NavigationSplitView console and the Menu Bar item ("15ms") appear.
2. Click the Menu Bar item to open the live telemetry popover, click "Inject Freeze" (3x) to see the menu bar switch to "FREEZE", test "Guarded Power Cycle..." (two-step inline confirmation in Dry-Run mode), and click "Open Console" -> "ISP Dossier PDF" to verify A4 PDF preview and export.

Privacy & Hardware Safety:
- Zero external servers are contacted during offline simulation.
- Local network permission (iOS) and com.apple.security.network.client (macOS Sandbox) are used solely when a user disables the simulator and enters their own local linkmedicd daemon URL.
- Source code is public under MIT: https://github.com/eeschimosu/linkmedic
```

---

## 4. App Store Archive, Entitlement & Asset Readiness Audit

Verified and fixed in [`apple/LinkMedic.xcodeproj/project.pbxproj`](../apple/LinkMedic.xcodeproj/project.pbxproj):

- [x] **iOS 1024×1024 App Icon opaque RGB (`hasAlpha: no`):** Flattened [`apple/Shared/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png`](../apple/Shared/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png) to opaque PNG24 (prevents App Store Connect `ITMS-90717` alpha rejection).
- [x] **Apple Privacy Manifest (`PrivacyInfo.xcprivacy`):** Added [`apple/Shared/PrivacyInfo.xcprivacy`](../apple/Shared/PrivacyInfo.xcprivacy) declaring `NSPrivacyTracking = false`, empty collected data types, and `NSPrivacyAccessedAPICategoryUserDefaults` (`CA92.1`); bundled into both `LinkMedic-iOS` and `LinkMedic-macOS`.
- [x] **iOS Info.plist keys:** `ITSAppUsesNonExemptEncryption = NO`, `NSLocalNetworkUsageDescription`, and full iPhone + iPad multitasking orientations (`UISupportedInterfaceOrientations` + `UISupportedInterfaceOrientations_iPad`).
- [x] **macOS Sandbox & Hardened Runtime:** Added [`apple/macOS/LinkMedicMac.entitlements`](../apple/macOS/LinkMedicMac.entitlements) (`com.apple.security.app-sandbox`, `com.apple.security.network.client`, `com.apple.security.files.user-selected.read-write`), `ENABLE_HARDENED_RUNTIME = YES`, and `ITSAppUsesNonExemptEncryption = NO`.
- [x] **Live Privacy Policy URL:** Deployed at `https://linkmedic.iglustar.io/privacy` (`HTTP 200`).
- [x] **Builds verified:** `LinkMedic-iOS` Release (`generic/platform=iOS`), `LinkMedic-iOS` Simulator, `LinkMedic-macOS` Release (`platform=macOS`), and `LinkMedicKit` `swift test` (4/4 pass).

---

## 5. Showcase Screenshots (`docs/screenshots/`)

All assets are opaque RGB PNG24 (`hasAlpha: no`) matching exact App Store Connect upload dimensions:

### iPhone 6.9" Display (`1320 × 2868`)
1. [`docs/screenshots/iphone-6.9-01-silent-freeze.png`](screenshots/iphone-6.9-01-silent-freeze.png) — Confirmed silent bridge freeze (`Link UP · TCP Dead`, `Telenet · no traffic`, dashed freeze waveform).
2. [`docs/screenshots/iphone-6.9-02-isp-dossier.png`](screenshots/iphone-6.9-02-isp-dossier.png) — On-device CoreGraphics A4 ISP Escalation Dossier PDF preview with `SIMULATED SAMPLE` badge and primary `Share PDF` action.
3. [`docs/screenshots/iphone-6.9-03-pulse-verified.png`](screenshots/iphone-6.9-03-pulse-verified.png) — Healthy dual-WAN telemetry (`Primary WAN Verified`, 3/3 TLS probes, Starlink standby).
4. [`docs/screenshots/iphone-6.9-04-outage-timeline.png`](screenshots/iphone-6.9-04-outage-timeline.png) — Forensic incident ledger (`outages.jsonl`) with carrier-UP / DNS-green / plug-cycled proof tags.

### iPad 13" Display (`2064 × 2752`)
1. [`docs/screenshots/ipad-13-01-silent-freeze.png`](screenshots/ipad-13-01-silent-freeze.png) — Confirmed silent bridge freeze on iPad Pro 13-inch.
2. [`docs/screenshots/ipad-13-02-isp-dossier.png`](screenshots/ipad-13-02-isp-dossier.png) — Side-by-side ISP Dossier summary + rendered A4 PDF preview on iPad Pro 13-inch.
3. [`docs/screenshots/ipad-13-03-pulse-verified.png`](screenshots/ipad-13-03-pulse-verified.png) — Healthy dual-WAN telemetry on iPad Pro 13-inch.
4. [`docs/screenshots/ipad-13-04-outage-timeline.png`](screenshots/ipad-13-04-outage-timeline.png) — Forensic incident ledger on iPad Pro 13-inch.

### macOS Desktop & Menu Bar (`2880 × 1800`, 16:10)
1. [`docs/screenshots/macos-01-menubar-freeze.png`](screenshots/macos-01-menubar-freeze.png) — Authentic macOS `LinkMedicMac.app` telemetry window showing silent bridge freeze detection and dual-WAN verification.
2. [`docs/screenshots/macos-02-isp-dossier.png`](screenshots/macos-02-isp-dossier.png) — Authentic macOS `LinkMedicMac.app` ISP Dossier view with side-by-side CoreGraphics A4 PDF preview.
