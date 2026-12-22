import {
  buildLlmsTxt,
  buildMcpDiscoveryDoc,
  buildOpenApiDoc,
  buildRobotsTxt,
  buildSitemapXml,
  MCP_TOOLS,
  normalizeSiteUrl,
} from "./spec.ts";
import {
  generateIspEscalationDossier,
  simulateWanOutage,
  validateWatchdogHysteresis,
} from "./tools.ts";

export interface Env {
  SITE_URL?: string;
  ASSETS?: {
    fetch: (request: Request) => Promise<Response>;
  };
}

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 60;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

const BASE_SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...BASE_SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

function textResponse(
  body: string,
  contentType: string,
  cacheControl = "public, max-age=300",
): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": cacheControl,
      ...BASE_SECURITY_HEADERS,
    },
  });
}

export function resetRateLimiterForTests(): void {
  rateBuckets.clear();
}

function checkRateLimit(
  request: Request,
  maxRequests = RATE_MAX_REQUESTS,
): { allowed: boolean; retryAfterS: number } {
  const ip =
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "unknown";
  const now = Date.now();
  const bucket = rateBuckets.get(ip);

  if (!bucket || now >= bucket.resetAt) {
    if (rateBuckets.size > 1000) {
      for (const [key, entry] of rateBuckets) {
        if (now >= entry.resetAt) rateBuckets.delete(key);
      }
    }
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return { allowed: true, retryAfterS: 0 };
  }

  if (bucket.count >= maxRequests) {
    return { allowed: false, retryAfterS: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  bucket.count += 1;
  return { allowed: true, retryAfterS: 0 };
}

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: Record<string, unknown>;
}

function rpcSuccess(id: string | number | null, result: unknown): Response {
  return jsonResponse({ jsonrpc: "2.0", id, result }, 200, {
    "Access-Control-Allow-Origin": "*",
    "MCP-Protocol-Version": "2025-03-26",
  });
}

function rpcError(
  id: string | number | null,
  code: number,
  message: string,
  httpStatus = 200,
): Response {
  return jsonResponse({ jsonrpc: "2.0", id, error: { code, message } }, httpStatus, {
    "Access-Control-Allow-Origin": "*",
    "MCP-Protocol-Version": "2025-03-26",
  });
}

async function handleMcp(request: Request, siteUrl: string): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Accept, MCP-Protocol-Version",
        ...BASE_SECURITY_HEADERS,
      },
    });
  }

  if (request.method !== "POST") {
    return jsonResponse(
      {
        error: "Method not allowed. Send JSON-RPC 2.0 requests via POST /mcp.",
        discovery: `${siteUrl}/.well-known/mcp.json`,
      },
      405,
      { Allow: "POST, OPTIONS" },
    );
  }

  const rl = checkRateLimit(request);
  if (!rl.allowed) {
    return rpcError(null, -32000, "Rate limit exceeded. Try again shortly.", 429);
  }

  const rawText = await request.text();
  if (rawText.length > 32 * 1024) {
    return rpcError(null, -32600, "Request payload too large", 413);
  }

  let body: JsonRpcRequest;
  try {
    body = JSON.parse(rawText) as JsonRpcRequest;
  } catch {
    return rpcError(null, -32700, "Parse error: invalid JSON", 400);
  }

  if (
    !body ||
    typeof body !== "object" ||
    body.jsonrpc !== "2.0" ||
    typeof body.method !== "string"
  ) {
    return rpcError(
      body?.id ?? null,
      -32600,
      "Invalid Request: expected JSON-RPC 2.0 object with string method",
      400,
    );
  }

  const id = body.id !== undefined ? body.id : null;

  switch (body.method) {
    case "initialize":
      return rpcSuccess(id, {
        protocolVersion: "2025-03-26",
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: "linkmedic-mcp",
          version: "0.2.0",
        },
        instructions:
          "Read-only LinkMedic failover simulation, hysteresis validation, and ISP escalation dossier tools. Zero real hardware mutations.",
      });

    case "notifications/initialized":
      return new Response(null, {
        status: 202,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "MCP-Protocol-Version": "2025-03-26",
          ...BASE_SECURITY_HEADERS,
        },
      });

    case "ping":
      return rpcSuccess(id, {});

    case "tools/list":
      return rpcSuccess(id, { tools: MCP_TOOLS });

    case "tools/call": {
      const params = body.params;
      if (!params || typeof params.name !== "string") {
        return rpcError(id, -32602, "Invalid params: tools/call requires params.name");
      }
      const toolArgs =
        params.arguments && typeof params.arguments === "object"
          ? (params.arguments as Record<string, unknown>)
          : {};

      let resultData: unknown;
      switch (params.name) {
        case "simulate_wan_outage":
          resultData = simulateWanOutage(toolArgs);
          break;
        case "generate_isp_escalation_dossier":
          resultData = generateIspEscalationDossier(toolArgs);
          break;
        case "validate_watchdog_hysteresis":
          resultData = validateWatchdogHysteresis(toolArgs);
          break;
        default:
          return rpcError(id, -32602, `Unknown tool: ${params.name}`);
      }

      return rpcSuccess(id, {
        content: [{ type: "text", text: JSON.stringify(resultData, null, 2) }],
        structuredContent: resultData,
        isError: false,
      });
    }

    default:
      return rpcError(id, -32601, `Method not found: ${body.method}`);
  }
}

async function handleSimulateApi(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        ...BASE_SECURITY_HEADERS,
      },
    });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed; use POST /api/v1/simulate" }, 405, {
      Allow: "POST, OPTIONS",
    });
  }
  const rl = checkRateLimit(request);
  if (!rl.allowed) {
    return jsonResponse({ error: "Rate limit exceeded" }, 429, {
      "Retry-After": String(rl.retryAfterS),
    });
  }
  const raw = await request.text();
  if (raw.length > 8 * 1024) {
    return jsonResponse({ error: "Payload too large" }, 413);
  }
  let parsed: Record<string, unknown> = {};
  if (raw.trim().length > 0) {
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }
  }
  return jsonResponse(simulateWanOutage(parsed), 200, { "Access-Control-Allow-Origin": "*" });
}

export async function handleRequest(request: Request, env?: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const siteUrl = normalizeSiteUrl(env?.SITE_URL);

  if (path === "/mcp") {
    return handleMcp(request, siteUrl);
  }

  if (path === "/robots.txt") {
    return textResponse(buildRobotsTxt(siteUrl), "text/plain; charset=utf-8");
  }

  if (path === "/sitemap.xml") {
    return textResponse(buildSitemapXml(siteUrl), "application/xml; charset=utf-8");
  }

  if (path === "/llms.txt") {
    return textResponse(buildLlmsTxt(siteUrl), "text/markdown; charset=utf-8");
  }

  if (path === "/openapi.json" || path === "/api/openapi.json") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return jsonResponse({ error: "Method not allowed" }, 405, { Allow: "GET, HEAD" });
    }
    return jsonResponse(buildOpenApiDoc(siteUrl), 200, {
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": "*",
    });
  }

  if (path === "/.well-known/mcp.json") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return jsonResponse({ error: "Method not allowed" }, 405, { Allow: "GET, HEAD" });
    }
    return jsonResponse(buildMcpDiscoveryDoc(siteUrl), 200, {
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": "*",
    });
  }

  if (path === "/api/v1/simulate") {
    return handleSimulateApi(request);
  }

  if (path.startsWith("/api/")) {
    return jsonResponse({ error: "Not found" }, 404);
  }

  if (env?.ASSETS) {
    return env.ASSETS.fetch(request);
  }
  return jsonResponse({ error: "Not found" }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
};
