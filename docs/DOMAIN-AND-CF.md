# LinkMedic Domain & Cloudflare Routing Plan

**Live Demo URL:** `https://linkmedic.ichim.me` (deployed via Wrangler v4 to `linkmedic-web`, `workers_dev: false`, custom domain active).
**Target Product Domain:** `linkmedic.app` (env-driven via `SITE_URL`).

## 1. Current Routing (`linkmedic.ichim.me`)

| Hostname | Target | Role |
|---|---|---|
| `linkmedic.ichim.me` | Cloudflare Worker (`linkmedic-web`) | Astro 5 + React 19 + Tailwind v4 site, interactive failover recorder, OpenAPI & Streamable HTTP MCP |
| `dl.linkmedic.ichim.me` | Cloudflare R2 bucket (`linkmedic-releases`, planned) | Signed Go daemon binaries (`linux/amd64`, `linux/arm64`, `darwin/arm64`), SHA-256 checksums |
| `linkmedic.ichim.me/.well-known/apple-app-site-association` | Static JSON (`application/json`) | iOS/macOS Universal Links for local daemon pairing QR |

## 2. Dedicated Launch Domain Migration (`linkmedic.app`)

When migrating to `linkmedic.app`:
- Add `linkmedic.app/*` route to the `linkmedic-web` Worker and set `SITE_URL=https://linkmedic.app`.
- Add `www.linkmedic.app` -> `https://linkmedic.app/$1` (301 redirect rule).
- Keep `linkmedic.ichim.me` as a permanent redirect or staging mirror.

## 3. Wrangler Configuration (`web/wrangler.jsonc`)

- Uses Cloudflare Workers Static Assets (`assets: { directory: "./dist" }`) with `compatibility_date: "2026-12-01"`.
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
