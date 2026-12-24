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
const MAX_RATE_BUCKETS = 2000;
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
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      for (const [key, entry] of rateBuckets) {
        if (now >= entry.resetAt) rateBuckets.delete(key);
      }
      // Hard bound even under flood within a single window.
      while (rateBuckets.size >= MAX_RATE_BUCKETS) {
        const oldestKey = rateBuckets.keys().next().value;
        if (oldestKey === undefined) break;
        rateBuckets.delete(oldestKey);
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

type RpcId = string | number | null;

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: Record<string, unknown>;
}

const MCP_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "MCP-Protocol-Version": "2025-03-26",
};

function isValidRpcId(val: unknown): val is RpcId {
  return (
    val === null || typeof val === "string" || (typeof val === "number" && Number.isFinite(val))
  );
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function evaluateRpcItem(raw: unknown): {
  payload: Record<string, unknown> | null;
  httpStatus: number;
} {
  if (!isPlainObject(raw)) {
    return {
      payload: {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request: expected JSON-RPC 2.0 object" },
      },
      httpStatus: 400,
    };
  }
  const body = raw as JsonRpcRequest;
  const hasId = Object.prototype.hasOwnProperty.call(body, "id") && body.id !== undefined;
  if (hasId && !isValidRpcId(body.id)) {
    return {
      payload: {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request: id must be string, number, or null" },
      },
      httpStatus: 400,
    };
  }
  const id: RpcId = hasId ? (body.id as RpcId) : null;

  if (body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return {
      payload: {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32600,
          message: "Invalid Request: expected JSON-RPC 2.0 object with string method",
        },
      },
      httpStatus: 400,
    };
  }

  // JSON-RPC 2.0 Notification (no `id` member): accept without a response payload.
  if (!hasId) {
    return { payload: null, httpStatus: 202 };
  }

  switch (body.method) {
    case "initialize":
      return {
        httpStatus: 200,
        payload: {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2025-03-26",
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "linkmedic-mcp", version: "0.2.0" },
            instructions:
              "Read-only LinkMedic failover simulation, hysteresis validation, and ISP escalation dossier tools. Zero real hardware mutations.",
          },
        },
      };

    case "ping":
      return { httpStatus: 200, payload: { jsonrpc: "2.0", id, result: {} } };

    case "tools/list":
      return { httpStatus: 200, payload: { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } } };

    case "tools/call": {
      const params = body.params;
      if (!isPlainObject(params) || typeof params.name !== "string") {
        return {
          httpStatus: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: "Invalid params: tools/call requires params.name" },
          },
        };
      }
      const toolArgs = isPlainObject(params.arguments) ? params.arguments : {};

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
          return {
            httpStatus: 200,
            payload: {
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: `Unknown tool: ${params.name}` },
            },
          };
      }

      return {
        httpStatus: 200,
        payload: {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(resultData, null, 2) }],
            structuredContent: resultData,
            isError: false,
          },
        },
      };
    }

    default:
      return {
        httpStatus: 200,
        payload: {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${body.method}` },
        },
      };
  }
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
    return jsonResponse(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32000, message: "Rate limit exceeded. Try again shortly." },
      },
      429,
      { ...MCP_HEADERS, "Retry-After": String(rl.retryAfterS) },
    );
  }

  const contentLength = Number(request.headers.get("Content-Length") || "0");
  if (Number.isFinite(contentLength) && contentLength > 32 * 1024) {
    return jsonResponse(
      { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request payload too large" } },
      413,
      MCP_HEADERS,
    );
  }

  const rawText = await request.text();
  if (rawText.length > 32 * 1024) {
    return jsonResponse(
      { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request payload too large" } },
      413,
      MCP_HEADERS,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return jsonResponse(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: invalid JSON" } },
      400,
      MCP_HEADERS,
    );
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0 || parsed.length > 20) {
      return jsonResponse(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Invalid Request: batch must contain 1..20 entries" },
        },
        400,
        MCP_HEADERS,
      );
    }
    const replies: Record<string, unknown>[] = [];
    for (const item of parsed) {
      const res = evaluateRpcItem(item);
      if (res.payload !== null) replies.push(res.payload);
    }
    if (replies.length === 0) {
      return new Response(null, {
        status: 202,
        headers: { ...MCP_HEADERS, ...BASE_SECURITY_HEADERS },
      });
    }
    return jsonResponse(replies, 200, MCP_HEADERS);
  }

  const single = evaluateRpcItem(parsed);
  if (single.payload === null) {
    return new Response(null, {
      status: 202,
      headers: { ...MCP_HEADERS, ...BASE_SECURITY_HEADERS },
    });
  }
  return jsonResponse(single.payload, single.httpStatus, MCP_HEADERS);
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
  const contentLength = Number(request.headers.get("Content-Length") || "0");
  if (Number.isFinite(contentLength) && contentLength > 8 * 1024) {
    return jsonResponse({ error: "Payload too large" }, 413);
  }
  const raw = await request.text();
  if (raw.length > 8 * 1024) {
    return jsonResponse({ error: "Payload too large" }, 413);
  }
  let parsed: Record<string, unknown> = {};
  if (raw.trim().length > 0) {
    try {
      const decoded: unknown = JSON.parse(raw);
      if (!isPlainObject(decoded)) {
        return jsonResponse({ error: "Request body must be a JSON object" }, 400);
      }
      parsed = decoded;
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
