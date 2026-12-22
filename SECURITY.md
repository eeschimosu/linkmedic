# Security Policy

LinkMedic controls physical smart-plug power cycles on local networks and exposes a local telemetry API. We treat security and hardware-safety bugs as top priority.

## Supported Versions

| Component | Version | Supported |
|---|---|---|
| `linkmedicd` (Go daemon) | `0.2.x` (`main`) | Yes |
| `LinkMedic` (Swift 6 iOS/macOS) | `main` | Yes |
| `web` / Cloudflare Worker | `main` | Yes |

## Reporting a Vulnerability

**Please do not open a public GitHub issue for security vulnerabilities.**

Use **GitHub Private Vulnerability Reporting** (*Security -> Advisories -> Report a vulnerability*) on this repository and include:
- Affected component (`daemon/`, `apple/`, or `web/worker/`) and commit SHA or version.
- Minimal reproduction steps (using `--sim-mode --dry-run` or `httptest.Server`, never live hardware).
- Potential impact (e.g., auth bypass, CSRF against loopback API, anti-boot-loop bypass, gateway self-sabotage bypass, secret disclosure).

We aim to acknowledge reports within 48 hours and publish a fix or mitigation before public disclosure.

## Built-In Security & Hardware-Safety Invariants

`linkmedicd` enforces the following controls by default:

- **Loopback-only by default:** Binds to `127.0.0.1:8742`. Non-loopback binds refuse to start without `LINKMEDIC_API_TOKEN` (except `--sim-mode --dry-run`).
- **Constant-time Bearer auth:** Protected endpoints (`/metrics`, `/api/v1/*`) validate `Authorization: Bearer <token>` with `crypto/subtle.ConstantTimeCompare` (`401 Unauthorized`).
- **Loopback CORS / CSRF guard:** Requests carrying an `Origin` header outside `localhost`, `127.0.0.1`, or `::1` are rejected with `403 Forbidden`.
- **Simulator isolation:** `POST /api/v1/sim/scenario` is only registered when `--sim-mode` is explicitly enabled (returns `404` in production).
- **Gateway self-sabotage prevention:** Config validation rejects non-HTTP(S) URLs and refuses startup if `plug.base_url` resolves to the same host as `unifi.base_url`.
- **Restart-safe anti-boot-loop limits:** Cycle timestamps persist atomically in `cycles.json` (with fallback to `outages.jsonl`) so daemon restarts never reset cooldowns or the 24-hour circuit breaker.
- **Safe defaults:** `--dry-run` defaults to `true`, sample configs ship with `"armed": false`, and secrets are loaded from `0600` files or environment variables—never emitted in logs or API responses.
- **Public web Worker (`web/worker/`):** Read-only failover simulator and MCP endpoint are per-IP rate-limited, have zero access to any real router or smart plug, and return strict `404` on unknown `/api/*` routes.
