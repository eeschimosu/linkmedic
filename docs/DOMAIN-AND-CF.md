# LinkMedic Domain & Cloudflare Routing Plan

**Canonical Live URL:** `https://linkmedic.iglustar.io` (deployed via Wrangler v4 to `linkmedic-web`, `workers_dev: false`, custom domain active).
**Compatibility Alias:** `https://linkmedic.ichim.me` (kept active on the same Worker with canonical `https://linkmedic.iglustar.io` so existing links never break).
**Target Product Domain:** `linkmedic.app` (env-driven via `SITE_URL`).

## 1. Current Routing (`linkmedic.iglustar.io`)

| Hostname | Target | Role |
|---|---|---|
| `linkmedic.iglustar.io` | Cloudflare Worker (`linkmedic-web`) | Astro 5 + React 19 + Tailwind v4 site, interactive failover recorder, OpenAPI & Streamable HTTP MCP |
| `linkmedic.ichim.me` | Cloudflare Worker (`linkmedic-web`) | Legacy alias serving canonical `https://linkmedic.iglustar.io` |
| `dl.linkmedic.iglustar.io` | Cloudflare R2 bucket (`linkmedic-releases`, planned) | Signed Go daemon binaries (`linux/amd64`, `linux/arm64`, `darwin/arm64`), SHA-256 checksums |
| `linkmedic.iglustar.io/.well-known/apple-app-site-association` | Static JSON (`application/json`) | iOS/macOS Universal Links for local daemon pairing QR |

## 2. Dedicated Launch Domain Migration (`linkmedic.app`)

When migrating to `linkmedic.app`:
- Add `linkmedic.app/*` route to the `linkmedic-web` Worker and set `SITE_URL=https://linkmedic.app`.
- Add `www.linkmedic.app` -> `https://linkmedic.app/$1` (301 redirect rule).
- Keep `linkmedic.iglustar.io` and `linkmedic.ichim.me` pointing cleanly at the canonical domain.

## 3. Wrangler Configuration (`web/wrangler.jsonc`)

- Uses Cloudflare Workers Static Assets (`assets: { directory: "./dist" }`) with `compatibility_date: "2026-12-01"`.
- MP4 requests go through the Worker (`run_worker_first`), which answers `Range` with `206 Partial Content`. Static assets always send the whole file, and Safari and iOS will not play that.
- Account ID is supplied at deploy time via `CLOUDFLARE_ACCOUNT_ID` (never hardcoded in tracked files).
- Deploy via:
  ```bash
  cd web && pnpm build && CLOUDFLARE_ACCOUNT_ID="<your-account-id>" wrangler deploy
  ```

## 4. Security Headers (`web/public/_headers`)

- `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`
- `X-Frame-Options: DENY`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- Self-hosted `Content-Security-Policy`
