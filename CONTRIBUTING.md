# Contributing to LinkMedic

Thanks for helping make dual-WAN homelabs and remote offices immune to silent bridge-modem freezes.

## Safety First

**Never point local development or automated tests at a real smart plug, modem, or production router.**

- Always run the daemon in `--sim-mode --dry-run` during development.
- Use RFC 5737 documentation IPs (`192.0.2.x`, `198.51.100.x`, `203.0.113.x`) and RFC 7042 documentation MACs (`00:00:5E:00:53:xx`) in tests, sample configs, and documentation.
- Do not weaken any of the six anti-boot-loop safety floors in `daemon/internal/config/config.go` or `daemon/internal/statemachine/fsm.go`.

## Repository Layout

| Directory | Purpose | Verification Command |
|---|---|---|
| `daemon/` | Zero-dependency Go watchdog (`linkmedicd`), FSM, smart-plug drivers, UniFi telemetry, Prometheus `/metrics`, REST + SSE API | `cd daemon && go vet ./... && go test -race -v ./...` |
| `apple/` | Native Swift 6 / SwiftUI iOS + macOS Menu Bar app and `LinkMedicKit` CoreGraphics PDF dossier generator | `cd apple/LinkMedicKit && swift test` |
| `web/` | Astro 5 + React 19 landing page, interactive chart recorder, OpenAPI 3.1, and Cloudflare Worker MCP endpoint | `cd web && pnpm test:worker && pnpm lint && pnpm check && pnpm build` |
| `docs/` | Architecture, visual spec, domain/routing notes, QA records | Markdown review |

## Adding a Smart-Plug Driver or Gateway Reader

New local-LAN hardware integrations are very welcome—especially plugs that support **hardware-enforced auto-restore timers** (like Shelly Gen2/3 `toggle_after` or Homey Pro native flows) so power always returns even if the daemon host or LAN loses connectivity mid-cycle.

When adding a driver under `daemon/internal/plug/`:
1. Implement `plug.Driver` (`Name() string` and `Cycle(ctx context.Context, offDuration time.Duration) (CycleResult, error)`).
2. Classify dial/connection errors before the HTTP request leaves the host as `plug.ErrClassPreSendUnreachable` so transient LAN/Tailscale blips never burn the 24-hour cycle budget or cooldown.
3. Classify ambiguous mid-flight disconnects as `plug.ErrClassPostSendUncertain` so the FSM conservatively counts the cycle and never boot-loops.
4. Keep credentials in `0600` files or environment variables—never log or serialize secrets in API responses.
5. Add offline `httptest.Server` contract tests in `daemon/internal/plug/plug_test.go`.

## Pull Request Checklist

- [ ] `go vet ./... && go test -race ./...` passes in `daemon/` (including the 10,000-tick anti-boot-loop property test).
- [ ] `swift test` passes in `apple/LinkMedicKit` (if touching Swift code).
- [ ] `pnpm test:worker && pnpm format:check && pnpm lint && pnpm check && pnpm build` passes in `web/` (if touching web or Worker code).
- [ ] No personal IPs, MACs, ISP account IDs, tokens, or private hostnames in diffs or commit messages.
- [ ] New behavior is documented in `README.md` or `docs/ARCHITECTURE.md`.

## License

By contributing to LinkMedic, you agree that your contributions will be licensed under the [MIT License](LICENSE).
