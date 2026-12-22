# LinkMedic Live E2E & Human-Role QA Review

**Date:** 21 Dec 2026
**Safety Guardrail Confirmed:** Zero real smart plugs switched; all live walkthroughs executed against offline hardware simulator & `--dry-run` safety locks.

## 1. Automated Verification Matrix

| Component | Command | Result |
|---|---|---|
| Go Watchdog Daemon (`daemon/`) | `go vet ./... && go test -race -v ./...` | **PASS** — All unit, HTTP API E2E, config safety-floor, and 10,000-tick randomized anti-boot-loop property tests passed (`6.7 MB` static binary). |
| Swift 6 Core & PDF (`apple/LinkMedicKit/`) | `swift test` | **PASS** — 3/3 Swift Testing tests passed in `0.096 s`, including live CoreGraphics A4 PDF generation & `PDFDocument` text extraction verification. |
| Native iOS Target (`apple/`) | `xcodebuild -scheme LinkMedic-iOS` (iOS 26.4 SDK) | **BUILD SUCCEEDED** — Installed & verified live in iOS 26.4 Simulator via T3 `device_*` tools. |
| Native macOS Target (`apple/`) | `xcodebuild -scheme LinkMedic-macOS` (macOS 27.3 SDK) | **BUILD SUCCEEDED** — `LinkMedicMac.app` with `MenuBarExtra` + `NavigationSplitView` (`1.1 MB` binary). |
| Astro 5 Landing Page (`web/`) | `pnpm check && pnpm lint && pnpm build` | **PASS** — 0 Astro/TS errors, 0 `oxlint` warnings, built in `736 ms`, deployed live to `https://linkmedic.iglustar.io`. |
| Playwright E2E (`1440×900` + `390×844`) | Headless Chrome desktop & mobile | **PASS** — 0 JS/console errors, 0 horizontal overflow on desktop & mobile, all interactive tabs verified. |

## 2. Human-Role Walkthroughs (Live iOS Simulator + Web)

### Role 1: Remote Founder Mid-Zoom Call (Silent Bridge Freeze + Failover)
- **Scenario:** Primary Telenet `F@ST3896LG-TN` (`eth3`) silently drops all new TCP/TLS flows while Ethernet carrier stays UP and DNS responds in `14 ms`.
- **Live Verification (iOS 26.4 Simulator):**
  - Baseline `Pulse` tab showed emerald live waveform, `Telenet (eth3)` (`TCP 15 ms`), `Starlink (eth4)` (`Standby OK`), and `3/3` TLS probes passing.
  - Triggered silent freeze via Offline Hardware Simulator: waveform dropped crimson, hero updated to `Probe Failure Detected`, `Independent WAN Verification` flagged **`Link UP · TCP Dead`** (`Carrier UP`, `DNS 14 ms`, `TCP Black-Hole`), and all 3 TLS endpoints reported `i/o timeout (carrier UP)` while `Starlink (eth4)` stayed green (`Standby OK`).
  - Tapped `Manual Guarded Power Cycle` -> native confirmation dialog clearly displayed `[DRY-RUN MODE] No real relay will switch. Cuts power to F@ST3896LG-TN for 30s so your gateway fails over to Starlink immediately.`
  - Confirmed cycle -> switched active route to `Starlink` (`Modem Booting (Backup Active)`), then tapped `Complete Recovery` -> logged new forensic incident `OUT-20261221-005` (`3m`, `Carrier UP`, `DNS Green`, `Starlink Held`, `Plug Cycled`).
- **Verdict:** Clear at a glance even under meeting stress; impossible to trigger a live cut accidentally.

### Role 2: Frustrated ISP Customer Exporting Refund Dossier PDF
- **Scenario:** Customer wants courtroom-grade timestamped evidence to demand a modem hardware swap and SLA credit.
- **Live Verification (iOS 26.4 Simulator + Web):**
  - Switched to `Outages` tab: confirmed `Logged Freezes` incremented to `5`, `Total Downtime: 90.5 min`, `Auto-Cycled: 3`, with `OUT-20261221-005` at the top of the ledger.
  - Switched to `Dossier` tab: live `PDFView` rendered `LinkMedic-ISP-Dossier-Telenet-2026-12-21-1356.pdf` inline as a crisp A4 vector PDF featuring the dark obsidian header bar, cobalt accent line, modem model/MAC (`F@ST3896LG-TN`, `MAC redacted`), 4-metric KPI strip (`5` incidents, `5` silent freezes, `90.5 min`, `EUR 11.42`), executive proof paragraph, UTC table, and formal 3-point ISP escalation demand — with one-tap native `Share PDF`.
- **Verdict:** Zero friction; immediately attachable to an ISP support ticket or ombudsman escalation.

### Role 3: UniFi Homelabber Configuring a Smart Plug Safely
- **Scenario:** Homelabber wants to verify smart-plug driver config and anti-boot-loop floors without risking a live relay cut.
- **Live Verification (iOS 26.4 Simulator + Web ConfigBuilder):**
  - Opened `Hardware & Guards` tab: inspected driver picker (`Homey Pro Flow`, `Shelly Gen2/3 Plug S`, `TP-Link / Matter Bridge`, `Offline Hardware Simulator`), verified `Dry-Run Safety Lock` enabled by default, verified steppers enforce safety floors (`Stuck Threshold >= 2`, `Backup Hold-Down >= 10 min`, `Cycle Cooldown >= 30 min`, `24h Circuit Breaker 1..6`).
  - Tapped `Run Safe Dry-Run Relay Check` -> immediate green confirmation: `[DRY-RUN OK] Verified Homey Pro Flow config for 'Fibaro Wall Plug · Modem (13.7 W)' (OFF 30s -> ON). Zero physical relay switched.`
  - Verified Web `ConfigBuilder` tab switching across Shelly Gen2/3, Homey Pro Flow, and TP-Link / Matter JSON + Docker command.
- **Verdict:** Inspires confidence; safety invariants are visibly enforced in both Go backend and SwiftUI UI.

## 3. Visual Polish Bugs Caught & Fixed During Review

1. **Dark-card text contrast override (`web/src/styles/global.css`):** Custom `.type-body` outside `@layer components` overrode Tailwind `text-white` / `text-[#CBD5E1]` inside the dark `FailoverTimelineStage` card. Fixed by wrapping typography helpers in `@layer components`; verified high-contrast white/slate rendering in v2 screenshots.
2. **Table wrap & sticky header anchor spacing (`web/src/pages/index.astro`):** Added `whitespace-nowrap` to `Always on` cells and `scroll-mt-20` to all section anchors so scrolled sections clear the fixed header cleanly.
3. **Mobile 390px Dossier table readability (`web/src/components/DossierPreview.tsx`):** Added dedicated stacked mobile rows (`sm:hidden`) while preserving the full 4-column table on `sm+` viewports; verified zero clipping and zero horizontal overflow on `390×844`.

## 4. Phase 2 Fresh-Eyes Audit, Security Hardening & Live Sync E2E (21 Dec 2026)

### Concrete Bugs Found & Fixed
1. **CLI `--dry-run` override bug (`daemon/cmd/linkmedicd/main.go`):** `--dry-run` defaulted to `true` and unconditionally overwrote `"dry_run": false` from a loaded `--config` file. Fixed via `flag.Visit` so explicit CLI flags override config while config values are preserved otherwise.
2. **Loopback CSRF & bearer-token hardening (`daemon/internal/api/server.go`, `daemon/cmd/linkmedicd/main.go`):**
   - Replaced wildcard `Access-Control-Allow-Origin: *` with strict loopback origin validation (`127.0.0.1` / `localhost` / `::1`), returning `403 Forbidden` to cross-origin browser requests.
   - Switched bearer auth to `crypto/subtle.ConstantTimeCompare` (`401 Unauthorized` with `WWW-Authenticate: Bearer`), refused non-loopback binds without `LINKMEDIC_API_TOKEN` (outside `--sim-mode --dry-run`), and omitted `/api/v1/sim/scenario` (`404`) when `--sim-mode` is off.
3. **UniFi WAN SLA drift parser (`daemon/internal/unifi/unifi.go`):** Added read-only `/rest/networkconf` parsing to detect when a UniFi UI edit silently clears `wan_sla`, plus real `httptest.Server` contract tests for UniFi, Shelly (`toggle_after`), Homey Flow, `DryRunWrapper`, and `PRE_SEND_UNREACHABLE` dial classification.
4. **Live Go Daemon <-> Swift 6 iOS App Client (`apple/LinkMedicKit/Sources/LinkMedicKit/DaemonAPIClient.swift`):** Implemented full Swift 6 `Sendable` `URLSession` client and verified live in iOS 26.4 Simulator against running `linkmedicd 0.2.0` (`Connected to linkmedicd 0.2.0 (Home Primary, sim-mode).`).
5. **macOS Menu Bar HUD two-step confirmation guard (`apple/macOS/LinkMedicMacApp.swift`):** Eliminated accidental 1-click relay cuts in `MenuBarExtra` by adding an inline two-step confirmation prompt, plus live dual-WAN latency pills and waveform sparkline.
6. **iOS Dossier button alignment (`apple/Shared/Views/DossierExportView.swift`):** Fixed 2-line button wrap (`Refresh PDF` + `Share PDF` sit flush on one line).

### Auth & Edge Exposure Verification (`https://linkmedic.iglustar.io`)
- Public marketing site, live interactive failover simulator, macOS HUD preview, and open-source daemon docs remain 100% open (no login wall on `/`).
- Static edge Worker (`workers_dev: false`) exposes zero admin, debug, or database endpoints (`404` verified on `/admin`, `/debug`, `/api/v1/status`, `/.env`).
- Local daemon mutating endpoints protected by bearer auth (`401`) + loopback CORS/CSRF guard (`403`) + simulator isolation (`404` when disabled).

## 5. Phase 4 Blind Review Fixes + SEO/AEO + Agent-Ready Layer (21 Dec 2026)

### Independent Fresh-Context Blind Review (`codex` / `gpt-6-luna`, high reasoning) — All 4 Findings Fixed
1. **[HIGH] Restart-safe cycle history & cooldown durability (`daemon/internal/statemachine/fsm.go`, `daemon/internal/ledger/ledger.go`, `daemon/cmd/linkmedicd/main.go`):** Added `RestoreCycleHistory` + `SetCyclePersistHook` + atomic `cycles.json` persistence (temp file + `os.Rename`, with fallback to `outages.jsonl` `PlugCycled` entries). Covered by `TestRestartRestoresCooldownAnd24hCircuitBreaker` & `TestCycleTimestampsPersistAtomicallyAcrossRestarts`.
2. **[MEDIUM] Atomic disk-first ledger append & error logging (`daemon/internal/ledger/ledger.go`, `daemon/internal/api/server.go`):** `Store.Append` now writes and `f.Sync()`s to disk before updating in-memory `events`, and callers log errors cleanly. Covered by `TestAppendFailureDoesNotPolluteInMemoryLedger`.
3. **[MEDIUM] Strict plug/gateway URL validation (`daemon/internal/config/config.go`):** Rejects malformed/non-HTTP(S) URLs and missing `plug.base_url` on non-mock drivers, and performs case-insensitive gateway self-sabotage hostname comparison. Covered by expanded `TestConfigSafetyFloorsRejectDangerousSettings`.
4. **[LOW] Safe-by-default ConfigBuilder snippets (`web/src/components/ConfigBuilder.tsx`):** Defaults all sample configs to `"dry_run": true` / `"armed": false` and `docker run ... --dry-run=true` with explicit activation instructions.

### Live SEO/AEO + Agent-Ready Layer (`https://linkmedic.iglustar.io`)
- **SEO & AEO:** `/robots.txt` (`text/plain`), `/sitemap.xml` (`application/xml`), `/llms.txt` (`text/markdown`), `<link rel="canonical">`, `SoftwareApplication` + `FAQPage` JSON-LD.
- **OpenAPI 3.1:** `GET /openapi.json` and `GET /api/openapi.json` + public read-only `POST /api/v1/simulate`.
- **WebMCP:** Feature-detected `navigator.modelContext.registerTool` registering `simulate_wan_outage` (wired live to hero simulator via `linkmedic:simulate`) and `generate_isp_escalation_dossier`.
- **Streamable HTTP MCP:** JSON-RPC 2.0 `POST /mcp` (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`) + `GET /.well-known/mcp.json`, per-IP rate-limited, zero real hardware mutations.

## 6. Phase 5 Scrolltide Redesign + Opus 5.5 100x Audit (21 Dec 2026)

- **Design Director Consult (1 Opus 5.5 call):** Audited against Scrolltide `house-style.md` + `patterns/`. Built strictly by Gemini Neon.
- **Signature Scroll Moment (`#incident`, 420svh desktop / 360svh portrait):** Single-rAF + Lenis (`lerp: 0.09`) pinned drawn-path topology (`web/src/components/IncidentScrollStage.astro`) tracing live `#3CF5B8` signal mint pulse across WAN1 -> silent bridge freeze while `UNIFI SLA` stays `HEALTHY` -> smart plug cuts `13.7 W -> 0.0 W` -> Starlink/LTE 2 s failover -> WAN1 healed -> 120-min cooldown ring -> `OUT-SIM-004 · 3m 32s` -> `#05070c` ink apron.
- **Scrolltide House Style Verbatim:** Clinical ink `#05070c`, single signal mint accent `#3CF5B8`, self-hosted WOFF2 fonts (`Archivo Variable`, `Inter Variable`, `Instrument Serif` italic on `"froze"`, `JetBrains Mono Variable`), `999px` pills, `28px` cards, `4px` HUD chips + single A4 paper dossier object (`#efe9df` / `#14161a`), edge-to-edge measured `LinkMedic` wordmark (`fitWordmark`).
- **Top 100x Product & Trust Upgrades:** Env-driven `SITE_URL` (`https://linkmedic.iglustar.io`, ready for `linkmedic.app`), real Prometheus `GET /metrics` endpoint in `linkmedicd`, Router-Lie lead column on Dossier with illustrative formula + RFC-7042 doc MACs (scrubbed private strings), real 1:1 24px macOS Menu Bar strip + iOS TestFlight (`6850350380`) + 7-day Detect-Only onboarding.
- **Live Verification (`https://linkmedic.iglustar.io`):** Playwright 0%, 25%, 50%, 75%, 100% scroll verified on `1440×900` + `390×844` (0 sideways scroll, 0 console/CSP errors, WebMCP + JSON-LD + all Phase 4 SEO/AEO/OpenAPI/MCP/JSON-404 endpoints green).

## 7. Phase 6 Light by Default + Daylight Instrument Redesign (22 Dec 2026)

- **Review:** one read-only Opus 5.6 reviewer (`claude-d`) compared the first design with Phase 5 across the landing page and the SwiftUI views.
- **Theme:** Light on every first visit, even when the operating system is dark. The Light/Dark toggle is saved in `localStorage` and applied before first paint. The apps default to Light with a Light/Dark/System picker.
- **Restored from the first design:** light ground, interactive menu bar demo, With LinkMedic / Router alone comparison, white A4 report sheet, real app screenshots.
- **Removed:** the pinned 420svh scroll film, Lenis, and four font families. The wiring diagram now sits beside normally scrolling steps.
- **Facts corrected:** the sample freeze is 5 min 32 s end to end (was shown as 3 min 32 s, which is only the 30 s power cut plus the 182 s boot). It is offline for 2 min 20 s before Starlink takes over, so the "before your call disconnects" claim is gone.
- **Dead links hidden:** the GitHub repository is private and there is no public TestFlight link, so both buttons stay hidden until `PUBLIC_REPO_OPEN` / `PUBLIC_TESTFLIGHT_URL` are set at build time.
- **Private data removed from defaults:** site name, modem MAC, account reference, plug ID and LAN host in the app and daemon samples are now generic.
- **Checks:** 40 Playwright checks (theme, persistence, no flash, axe WCAG AA in both themes at 390 and 1440, no sideways scroll from 320 to 1920, WebMCP, copy buttons, links, console), iOS and macOS builds, Swift and Go tests.
