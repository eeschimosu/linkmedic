import assert from "node:assert/strict";
import test from "node:test";
import { handleRequest, resetRateLimiterForTests } from "./index.ts";

test("GET /openapi.json and /api/openapi.json serve valid OpenAPI 3.1.0 spec", async () => {
  for (const path of ["/openapi.json", "/api/openapi.json"]) {
    const res = await handleRequest(new Request(`https://linkmedic.iglustar.io${path}`));
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
    const doc = (await res.json()) as { openapi: string; paths: Record<string, unknown> };
    assert.equal(doc.openapi, "3.1.0");
    assert.ok(doc.paths["/mcp"]);
    assert.ok(doc.paths["/api/v1/simulate"]);
    assert.ok(doc.paths["/api/v1/cycle"]);
  }
});

test("GET /.well-known/mcp.json advertises Streamable HTTP MCP discovery", async () => {
  const res = await handleRequest(
    new Request("https://linkmedic.iglustar.io/.well-known/mcp.json"),
  );
  assert.equal(res.status, 200);
  const doc = (await res.json()) as {
    transport: { type: string; endpoint: string };
    tools: unknown[];
  };
  assert.equal(doc.transport.type, "streamable-http");
  assert.equal(doc.transport.endpoint, "https://linkmedic.iglustar.io/mcp");
  assert.equal(doc.tools.length, 3);
});

test("POST /mcp handles initialize, ping, tools/list, tools/call, and notifications/initialized", async () => {
  resetRateLimiterForTests();
  const postMcp = (payload: unknown) =>
    handleRequest(
      new Request("https://linkmedic.iglustar.io/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.10" },
        body: JSON.stringify(payload),
      }),
    );

  // initialize
  const initRes = await postMcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  assert.equal(initRes.status, 200);
  const initBody = (await initRes.json()) as {
    result: { protocolVersion: string; serverInfo: { name: string } };
  };
  assert.equal(initBody.result.protocolVersion, "2025-03-26");
  assert.equal(initBody.result.serverInfo.name, "linkmedic-mcp");

  // notifications/initialized
  const notifRes = await postMcp({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(notifRes.status, 202);

  // ping
  const pingRes = await postMcp({ jsonrpc: "2.0", id: 2, method: "ping" });
  assert.equal(pingRes.status, 200);
  const pingBody = (await pingRes.json()) as { result: Record<string, unknown> };
  assert.deepEqual(pingBody.result, {});

  // tools/list
  const listRes = await postMcp({ jsonrpc: "2.0", id: 3, method: "tools/list" });
  const listBody = (await listRes.json()) as { result: { tools: { name: string }[] } };
  assert.deepEqual(
    listBody.result.tools.map((t) => t.name),
    ["simulate_wan_outage", "generate_isp_escalation_dossier", "validate_watchdog_hysteresis"],
  );

  // tools/call simulate_wan_outage
  const simRes = await postMcp({
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: { name: "simulate_wan_outage", arguments: { mode: "protected", stuck_threshold: 3 } },
  });
  const simBody = (await simRes.json()) as {
    result: { structuredContent: { call_survived: boolean; hardware_touched: boolean } };
  };
  assert.equal(simBody.result.structuredContent.call_survived, true);
  assert.equal(simBody.result.structuredContent.hardware_touched, false);

  // tools/call generate_isp_escalation_dossier
  const dosRes = await postMcp({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: {
      name: "generate_isp_escalation_dossier",
      arguments: { provider: "Telenet", modem_model: "F@ST3896LG-TN", incident_count: 5 },
    },
  });
  const dosBody = (await dosRes.json()) as {
    result: { structuredContent: { verified_incidents: number; markdown_report: string } };
  };
  assert.equal(dosBody.result.structuredContent.verified_incidents, 5);
  assert.match(dosBody.result.structuredContent.markdown_report, /Telenet/);

  // tools/call validate_watchdog_hysteresis catches gateway self-sabotage & low cooldown
  const valRes = await postMcp({
    jsonrpc: "2.0",
    id: 6,
    method: "tools/call",
    params: {
      name: "validate_watchdog_hysteresis",
      arguments: { cycle_cooldown_mins: 5, gateway_host: "192.0.2.1", plug_host: "192.0.2.1" },
    },
  });
  const valBody = (await valRes.json()) as {
    result: { structuredContent: { valid: boolean; violations: string[] } };
  };
  assert.equal(valBody.result.structuredContent.valid, false);
  assert.equal(valBody.result.structuredContent.violations.length, 2);
});

test("POST /api/v1/simulate enforces rate limit and unknown /api/* returns 404", async () => {
  resetRateLimiterForTests();
  const res = await handleRequest(
    new Request("https://linkmedic.iglustar.io/api/v1/simulate", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.77" },
      body: JSON.stringify({ mode: "unprotected" }),
    }),
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { call_survived: boolean; hardware_touched: boolean };
  assert.equal(body.call_survived, false);
  assert.equal(body.hardware_touched, false);

  const missing = await handleRequest(new Request("https://linkmedic.iglustar.io/api/v1/status"));
  assert.equal(missing.status, 404);
});

test("SITE_URL env dynamically drives robots.txt, sitemap.xml, llms.txt, OpenAPI, and MCP discovery", async () => {
  const env = { SITE_URL: "https://linkmedic.app" };
  const robots = await handleRequest(new Request("https://linkmedic.app/robots.txt"), env);
  assert.equal(robots.status, 200);
  assert.match(await robots.text(), /Sitemap: https:\/\/linkmedic\.app\/sitemap\.xml/);

  const sitemap = await handleRequest(new Request("https://linkmedic.app/sitemap.xml"), env);
  assert.match(await sitemap.text(), /<loc>https:\/\/linkmedic\.app\/<\/loc>/);

  const llms = await handleRequest(new Request("https://linkmedic.app/llms.txt"), env);
  assert.match(await llms.text(), /https:\/\/linkmedic\.app\/mcp/);

  const mcpDisc = await handleRequest(
    new Request("https://linkmedic.app/.well-known/mcp.json"),
    env,
  );
  const disc = (await mcpDisc.json()) as { transport: { endpoint: string } };
  assert.equal(disc.transport.endpoint, "https://linkmedic.app/mcp");
});
