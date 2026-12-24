export const DEFAULT_SITE_URL = "https://linkmedic.iglustar.io";

export function normalizeSiteUrl(raw?: string): string {
  const trimmed = (raw || DEFAULT_SITE_URL).trim().replace(/\/+$/, "");
  return trimmed.startsWith("http://") || trimmed.startsWith("https://")
    ? trimmed
    : DEFAULT_SITE_URL;
}

export const MCP_TOOLS = [
  {
    name: "simulate_wan_outage",
    description:
      "Run a deterministic, read-only simulation of a silent bridge-mode ISP freeze and smart-plug failover recovery timeline. Never contacts real routers or smart plugs.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        mode: {
          type: "string",
          enum: ["protected", "unprotected"],
          default: "protected",
          description:
            "Compare LinkMedic smart-plug auto-recovery against standard router WAN SLA.",
        },
        stuck_threshold: {
          type: "integer",
          minimum: 2,
          maximum: 8,
          default: 3,
          description: "Consecutive failed 60s TCP/TLS probe ticks before triggering recovery.",
        },
        plug_off_seconds: {
          type: "integer",
          minimum: 15,
          maximum: 120,
          default: 30,
          description:
            "Duration smart plug keeps modem powered off to clear frozen NAT/forwarding plane.",
        },
        backup_wan: { type: "string", default: "Starlink" },
        isp_provider: { type: "string", default: "Telenet" },
      },
    },
  },
  {
    name: "generate_isp_escalation_dossier",
    description:
      "Generate a structured ISP Escalation & Refund Dossier (JSON + Markdown) with executive forensic proof and pro-rata SLA credit estimate.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        provider: { type: "string", default: "Telenet" },
        modem_model: { type: "string", default: "F@ST3896LG-TN" },
        modem_mac: { type: "string", default: "00:00:5E:00:53:01" },
        bridge_mode: { type: "boolean", default: true },
        monthly_fee_eur: { type: "number", minimum: 0, maximum: 1000, default: 68.5 },
        incident_count: { type: "integer", minimum: 1, maximum: 50, default: 4 },
        total_downtime_minutes: { type: "number", minimum: 1, maximum: 10000, default: 87.5 },
      },
    },
  },
  {
    name: "validate_watchdog_hysteresis",
    description:
      "Validate a proposed linkmedicd hysteresis & smart-plug configuration against all six non-bypassable anti-boot-loop safety invariants.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        stuck_threshold: { type: "integer", default: 3 },
        backup_hold_down_mins: { type: "integer", default: 15 },
        cycle_cooldown_mins: { type: "integer", default: 120 },
        max_cycles_per_24h: { type: "integer", default: 4 },
        plug_off_seconds: { type: "integer", default: 30 },
        modem_boot_grace_secs: { type: "integer", default: 240 },
        endpoints_count: { type: "integer", default: 3 },
        gateway_host: { type: "string" },
        plug_host: { type: "string" },
      },
    },
  },
  {
    name: "check_site",
    description:
      "Check whether a public website works, from Cloudflare's network: name lookup, every redirect, certificate chain and expiry, HTTP status and HSTS. Use it to tell a broken site from a broken local connection.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["url"],
      properties: {
        url: {
          type: "string",
          maxLength: 2000,
          description: "A public web address, such as example.com.",
        },
      },
    },
  },
] as const;

export function buildMcpDiscoveryDoc(siteUrl = DEFAULT_SITE_URL) {
  const base = normalizeSiteUrl(siteUrl);
  return {
    mcpVersion: "2025-03-26",
    name: "linkmedic-mcp",
    version: "0.3.0",
    description:
      "Read-only Streamable HTTP MCP server for LinkMedic: live site checks, silent ISP-freeze failover simulation, hysteresis safety validation, and ISP escalation dossier generation. Zero real hardware mutations.",
    transport: {
      type: "streamable-http",
      endpoint: `${base}/mcp`,
    },
    capabilities: {
      tools: { listChanged: false },
    },
    authentication: {
      type: "none",
      note: "Read-only public simulation and template tools; rate-limited per client IP.",
    },
    links: {
      homepage: `${base}/`,
      openapi: `${base}/openapi.json`,
      llms: `${base}/llms.txt`,
      repository: "https://github.com/eeschimosu/linkmedic",
    },
    tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
  };
}

export function buildOpenApiDoc(siteUrl = DEFAULT_SITE_URL) {
  const base = normalizeSiteUrl(siteUrl);
  return {
    openapi: "3.1.0",
    info: {
      title: "LinkMedic Watchdog & Failover Simulator API",
      version: "0.3.0",
      summary:
        "Silent ISP-freeze watchdog daemon REST API and public read-only edge failover simulator",
      description: `Documents both the public read-only failover simulation endpoints hosted on ${base} and the local LAN/Tailnet Go daemon (linkmedicd) REST API.`,
      license: {
        name: "MIT",
        url: "https://opensource.org/licenses/MIT",
      },
    },
    servers: [
      {
        url: base,
        description: "Public read-only edge failover simulator & Streamable HTTP MCP endpoint",
      },
      {
        url: "http://127.0.0.1:8742",
        description:
          "Local linkmedicd watchdog daemon (loopback by default; Bearer token required on LAN/Tailnet)",
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description: "Configured via LINKMEDIC_API_TOKEN on linkmedicd.",
        },
      },
      schemas: {
        SimulateRequest: MCP_TOOLS[0].inputSchema,
        CheckReport: {
          type: "object",
          required: ["target", "checked_at", "vantage", "verdict", "headline", "checks", "hops"],
          properties: {
            target: { type: "string" },
            checked_at: { type: "string", format: "date-time" },
            vantage: { type: "string", example: "Cloudflare BRU" },
            verdict: { type: "string", enum: ["ok", "warn", "fail"] },
            headline: { type: "string" },
            checks: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  id: {
                    type: "string",
                    enum: ["dns", "redirects", "certificate", "answer", "hsts"],
                  },
                  label: { type: "string" },
                  level: { type: "string", enum: ["ok", "info", "warn", "fail"] },
                  detail: { type: "string" },
                },
              },
            },
            dns: { type: "object" },
            hops: { type: "array", items: { type: "object" } },
          },
        },
        StatusResponse: {
          type: "object",
          properties: {
            version: { type: "string", example: "0.3.0" },
            site_name: { type: "string", example: "Home Primary" },
            sim_mode: { type: "boolean" },
            plug_name: { type: "string" },
            plug_driver: { type: "string", enum: ["homey", "shelly", "tplink_matter", "mock"] },
            status: {
              type: "object",
              properties: {
                state: {
                  type: "string",
                  enum: [
                    "HEALTHY",
                    "DEGRADED",
                    "SILENT_FREEZE",
                    "CYCLING_PLUG",
                    "RECOVERING",
                    "COOLDOWN_LOCKED",
                    "CIRCUIT_OPEN",
                  ],
                },
                consecutive_failures: { type: "integer" },
                cycles_in_last_24h: { type: "integer" },
                max_cycles_per_24h: { type: "integer" },
                cooldown_remaining_s: { type: "integer" },
                armed: { type: "boolean" },
                dry_run: { type: "boolean" },
              },
            },
          },
        },
        ManualCycleRequest: {
          type: "object",
          required: ["confirm"],
          properties: {
            confirm: { type: "boolean", const: true },
            reason: { type: "string" },
          },
        },
        ArmRequest: {
          type: "object",
          required: ["armed"],
          properties: {
            armed: { type: "boolean" },
          },
        },
      },
    },
    paths: {
      "/api/health": {
        servers: [{ url: base, description: "The website's own Worker" }],
        get: {
          operationId: "getHealth",
          summary: "Liveness check",
          responses: {
            "200": {
              description: "The Worker is answering",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["ok", "service"],
                    properties: {
                      ok: { type: "boolean", const: true },
                      service: { type: "string", const: "linkmedic" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/api/v1/simulate": {
        servers: [
          {
            url: base,
            description: "Public read-only edge failover simulator",
          },
        ],
        post: {
          operationId: "simulateWanOutage",
          summary:
            "Simulate a silent bridge-mode freeze & smart-plug failover timeline (public, read-only)",
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/SimulateRequest" },
              },
            },
          },
          responses: {
            "200": {
              description: "Deterministic failover simulation result (zero real hardware calls)",
            },
            "400": { description: "Invalid JSON request body" },
            "429": { description: "Rate limit exceeded" },
          },
        },
      },
      "/api/v1/check": {
        servers: [{ url: base, description: "Public site check, run from Cloudflare's network" }],
        get: {
          operationId: "checkSite",
          summary: "Name lookup, redirects, certificate chain and answer of a public website",
          description:
            "Reports have the same shape as `linkmedicd check --json`. A report is reused for 60 seconds; 20 checks per minute per visitor. Private names, IP addresses and non-standard ports are refused.",
          parameters: [
            {
              name: "url",
              in: "query",
              required: true,
              schema: { type: "string", maxLength: 2000 },
              example: "https://example.com",
            },
          ],
          responses: {
            "200": {
              description: "The report, also when the site is broken",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/CheckReport" } },
              },
            },
            "400": { description: "Not a public web address" },
            "429": { description: "Rate limit exceeded" },
          },
        },
      },
      "/api/v1/badge.svg": {
        servers: [{ url: base, description: "Public site check, run from Cloudflare's network" }],
        get: {
          operationId: "checkBadge",
          summary: "The same check as an SVG badge for a README",
          parameters: [{ name: "url", in: "query", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "SVG badge, cached for 10 minutes" } },
        },
      },
      "/mcp": {
        servers: [
          {
            url: base,
            description: "Public read-only Streamable HTTP MCP endpoint",
          },
        ],
        post: {
          operationId: "mcpJsonRpc",
          summary:
            "Streamable HTTP MCP JSON-RPC 2.0 endpoint (initialize, ping, tools/list, tools/call)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["jsonrpc", "method"],
                  properties: {
                    jsonrpc: { type: "string", const: "2.0" },
                    id: { type: ["string", "integer", "null"] },
                    method: {
                      type: "string",
                      enum: [
                        "initialize",
                        "notifications/initialized",
                        "ping",
                        "tools/list",
                        "tools/call",
                      ],
                    },
                    params: { type: "object" },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "JSON-RPC 2.0 response payload" },
            "202": { description: "Notification accepted" },
            "429": { description: "Rate limit exceeded" },
          },
        },
      },
      "/healthz": {
        servers: [{ url: "http://127.0.0.1:8742", description: "Local linkmedicd daemon" }],
        get: {
          operationId: "daemonHealthz",
          summary: "Local daemon liveness probe (`linkmedicd`)",
          responses: { "200": { description: "Daemon healthy" } },
        },
      },
      "/metrics": {
        servers: [{ url: "http://127.0.0.1:8742", description: "Local linkmedicd daemon" }],
        get: {
          operationId: "daemonPrometheusMetrics",
          summary: "Prometheus exposition metrics (`linkmedicd`)",
          security: [{ bearerAuth: [] }],
          responses: {
            "200": { description: "Prometheus text/plain exposition format" },
            "401": { description: "Unauthorized" },
          },
        },
      },
      "/api/v1/status": {
        servers: [{ url: "http://127.0.0.1:8742", description: "Local linkmedicd daemon" }],
        get: {
          operationId: "daemonGetStatus",
          summary: "Current watchdog FSM state, WAN interfaces, and probe telemetry (`linkmedicd`)",
          security: [{ bearerAuth: [] }],
          responses: {
            "200": {
              description: "Current daemon status",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/StatusResponse" } },
              },
            },
            "401": { description: "Missing or invalid Bearer token" },
          },
        },
      },
      "/api/v1/outages": {
        servers: [{ url: "http://127.0.0.1:8742", description: "Local linkmedicd daemon" }],
        get: {
          operationId: "daemonListOutages",
          summary: "List recorded outage events from outages.jsonl (`linkmedicd`)",
          security: [{ bearerAuth: [] }],
          responses: {
            "200": { description: "Chronological outage ledger" },
            "401": { description: "Unauthorized" },
          },
        },
      },
      "/api/v1/dossier": {
        servers: [{ url: "http://127.0.0.1:8742", description: "Local linkmedicd daemon" }],
        get: {
          operationId: "daemonGetDossier",
          summary: "Build ISP Escalation & Refund Dossier in JSON or Markdown (`linkmedicd`)",
          security: [{ bearerAuth: [] }],
          parameters: [
            {
              name: "format",
              in: "query",
              required: false,
              schema: { type: "string", enum: ["json", "markdown"] },
            },
          ],
          responses: {
            "200": { description: "Structured dossier JSON or Markdown report" },
            "401": { description: "Unauthorized" },
          },
        },
      },
      "/api/v1/cycle": {
        servers: [{ url: "http://127.0.0.1:8742", description: "Local linkmedicd daemon" }],
        post: {
          operationId: "daemonManualCycle",
          summary:
            "Trigger a guarded manual smart-plug cycle (`linkmedicd`, requires confirm=true)",
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/ManualCycleRequest" } },
            },
          },
          responses: {
            "200": { description: "Cycle decision executed or dry-run logged" },
            "401": { description: "Unauthorized" },
            "403": { description: "Cross-origin browser request blocked" },
            "409": {
              description:
                "Blocked by confirmation, boot-grace, rate-limit, or 24h circuit breaker",
            },
          },
        },
      },
      "/api/v1/arm": {
        servers: [{ url: "http://127.0.0.1:8742", description: "Local linkmedicd daemon" }],
        post: {
          operationId: "daemonSetArmed",
          summary: "Arm or disarm automatic silent-freeze smart-plug cycling (`linkmedicd`)",
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/ArmRequest" } },
            },
          },
          responses: {
            "200": { description: "Updated daemon status" },
            "401": { description: "Unauthorized" },
          },
        },
      },
      "/api/v1/events": {
        servers: [{ url: "http://127.0.0.1:8742", description: "Local linkmedicd daemon" }],
        get: {
          operationId: "daemonEventsSSE",
          summary: "Server-Sent Events live status stream (`linkmedicd`)",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "text/event-stream telemetry updates" } },
        },
      },
    },
  };
}

export function buildRobotsTxt(siteUrl = DEFAULT_SITE_URL): string {
  const base = normalizeSiteUrl(siteUrl);
  return [
    "User-agent: *",
    "Allow: /",
    "",
    "# AI / LLM discovery",
    `# See ${base}/llms.txt`,
    `# OpenAPI 3.1: ${base}/openapi.json`,
    `# MCP discovery: ${base}/.well-known/mcp.json`,
    "",
    `Sitemap: ${base}/sitemap.xml`,
    "",
  ].join("\n");
}

export function buildSitemapXml(siteUrl = DEFAULT_SITE_URL): string {
  const base = normalizeSiteUrl(siteUrl);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${base}/</loc>
    <lastmod>2026-12-22</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${base}/check/</loc>
    <lastmod>2026-12-24</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${base}/privacy/</loc>
    <lastmod>2026-12-24</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>
  <url>
    <loc>${base}/terms/</loc>
    <lastmod>2026-12-24</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>
  <url>
    <loc>${base}/llms.txt</loc>
    <lastmod>2026-12-22</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>${base}/openapi.json</loc>
    <lastmod>2026-12-22</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
</urlset>
`;
}

export function buildLlmsTxt(siteUrl = DEFAULT_SITE_URL): string {
  const base = normalizeSiteUrl(siteUrl);
  return `# LinkMedic

> Silent ISP-freeze watchdog daemon (Go), native Swift 6 Apple app (iOS TestFlight 6850350380 + macOS Menu Bar), and ISP Escalation / Refund Dossier PDF generator.

LinkMedic detects silent bridge-mode cable and fiber modem freezes where physical Ethernet link stays UP and ICMP/DNS probes still answer, yet every new TCP, TLS, HTTPS, or WireGuard connection silently black-holes, fooling router WAN SLA checks while dual-WAN backup (Starlink or 5G/LTE) sits ready.

## Core Invariants (Anti-Boot-Loop State Machine)

1. Consecutive failure threshold (\`stuck_threshold\`): Default \`3\` ticks (~3.5 min), enforced floor \`>= 2\`.
2. Backup WAN hold-down (\`backup_hold_down_mins\`): Default \`15 min\`, enforced floor \`>= 10 min\` so it never collides with UniFi's 600 s WAN SLA hold-down.
3. Hard cycle cooldown (\`cycle_cooldown_mins\`): Default \`120 min\`, enforced floor \`>= 30 min\`.
4. 24-hour circuit breaker (\`max_cycles_per_24h\`): Default \`4\` cycles, enforced range \`1..6\`, persisted atomically in \`cycles.json\` across daemon restarts.
5. Pre-send unreachable guard: Pre-send TCP/TLS dial errors (\`PRE_SEND_UNREACHABLE\`) never burn cooldown or 24-hour retry budget.
6. Gateway self-sabotage & CSRF guard: Strict URL validation rejects targeting the gateway host; cross-origin browser calls return \`403 Forbidden\`; non-loopback binds require \`LINKMEDIC_API_TOKEN\`.

## Machine-Readable Endpoints & Agent Tools

- Web Home & Interactive Scroll Telemetry: ${base}/
- OpenAPI 3.1 Specification: ${base}/openapi.json (alias: ${base}/api/openapi.json)
- Site Check ("is it the site, or your line?"): ${base}/check/ (JSON: GET ${base}/api/v1/check?url=example.com, badge: GET ${base}/api/v1/badge.svg?url=example.com)
- Link Inspector (broken links and redirect chains in pasted text): ${base}/#links
- Same check from your own connection: \`linkmedicd check example.com\` (Go), or as a GitHub Action: \`uses: eeschimosu/linkmedic@main\`
- Public Read-Only Failover Simulator API: POST ${base}/api/v1/simulate
- Streamable HTTP MCP Endpoint (JSON-RPC 2.0): POST ${base}/mcp
- MCP Server Discovery: ${base}/.well-known/mcp.json
- WebMCP Browser Tools (\`navigator.modelContext\`): \`simulate_wan_outage\`, \`generate_isp_escalation_dossier\`, \`check_site\`
- iOS TestFlight App ID: 6850350380
- Source Code (MIT Daemon + Swift 6 App): https://github.com/eeschimosu/linkmedic
`;
}
