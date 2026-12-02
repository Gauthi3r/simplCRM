/**
 * The JSON-RPC layer: what a stateless tools-only MCP server answers.
 *
 *   cd functions && npm run build && node --test lib/crm/mcp-protocol.test.js
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { FIXTURE_NOW, OPERATOR_CLAIMS, OPERATOR_UID, recordingCrm, SERVER_INFO } from "./mcp-fixtures";
import { handleMcpMessage, MCP_PROTOCOL_VERSIONS, negotiateProtocolVersion } from "./mcp-protocol";
import { crmMcpInstructions } from "./mcp-tools";

function handle(message: unknown, onToolCall?: (name: string, failed: boolean) => void) {
  return handleMcpMessage({
    message,
    caller: { uid: OPERATOR_UID, token: OPERATOR_CLAIMS },
    now: FIXTURE_NOW,
    dependencies: recordingCrm().dependencies,
    serverInfo: SERVER_INFO,
    onToolCall,
  });
}

async function result(message: unknown): Promise<Record<string, unknown>> {
  const outcome = await handle(message);
  assert.equal(outcome.status, 200);
  assert.ok("result" in outcome.body, JSON.stringify(outcome.body));
  return outcome.body.result as Record<string, unknown>;
}

async function errorCode(message: unknown): Promise<number> {
  const outcome = await handle(message);
  assert.notEqual(outcome.status, 202);
  if (outcome.status === 202) {
    return assert.fail("expected a body");
  }
  assert.ok("error" in outcome.body, JSON.stringify(outcome.body));
  return outcome.body.error.code;
}

describe("initialize", () => {
  it("echoes a supported version and offers the newest otherwise", () => {
    for (const version of MCP_PROTOCOL_VERSIONS) {
      assert.equal(negotiateProtocolVersion(version), version);
    }
    for (const version of ["2099-01-01", "2024-11-05", undefined, 20250618]) {
      assert.equal(negotiateProtocolVersion(version), "2025-11-25");
    }
  });

  it("declares tools only, and sends the instructions without the product fields in serverInfo", async () => {
    const body = await result({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
    });

    assert.deepEqual(body, {
      protocolVersion: "2025-06-18",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: SERVER_INFO.name, title: SERVER_INFO.title, version: SERVER_INFO.version },
      instructions: crmMcpInstructions(SERVER_INFO),
    });
    assert.match(String(body.instructions), /^SimplCRM: /);
    assert.match(String(body.instructions), /Customers of an invented note-taking app\./);
    assert.match(String(body.instructions), /UTC timezone/);
  });
});

describe("message handling", () => {
  it("accepts notifications and client responses with 202 and no body", async () => {
    for (const message of [
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } },
      { jsonrpc: "2.0", id: 7, result: {} },
      { jsonrpc: "2.0", id: 7, error: { code: 1, message: "x" } },
    ]) {
      assert.deepEqual(await handle(message), { status: 202 }, JSON.stringify(message));
    }
  });

  it("answers ping", async () => {
    assert.deepEqual(await result({ jsonrpc: "2.0", id: "p", method: "ping" }), {});
  });

  it("refuses what is not a JSON-RPC 2.0 message with a 400", async () => {
    for (const message of [
      [{ jsonrpc: "2.0", id: 1, method: "ping" }],
      { id: 1, method: "ping" },
      { jsonrpc: "1.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", id: 1, method: 7 },
      { jsonrpc: "2.0", id: { nested: true }, method: "ping" },
      { jsonrpc: "2.0", id: null, method: "ping" },
      "ping",
      null,
    ]) {
      const outcome = await handle(message);
      assert.equal(outcome.status, 400, JSON.stringify(message));
    }
  });

  it("answers an unknown method and bad params in the body, not the status", async () => {
    assert.equal(await errorCode({ jsonrpc: "2.0", id: 1, method: "resources/list" }), -32601);
    assert.equal(await errorCode({ jsonrpc: "2.0", id: 1, method: "tools/list", params: [] }), -32602);
  });
});

describe("tools", () => {
  it("lists the catalogue in one page", async () => {
    const body = await result({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    assert.equal((body.tools as unknown[]).length, 8);
    assert.equal("nextCursor" in body, false);
  });

  it("calls a tool, and reports the call without its arguments", async () => {
    const seen: Array<[string, boolean]> = [];
    const outcome = await handle(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "crm_get_customer", arguments: { accountId: "acct-1" } },
      },
      (name, failed) => seen.push([name, failed]),
    );

    assert.equal(outcome.status, 200);
    assert.ok(outcome.status === 200 && "result" in outcome.body);
    assert.deepEqual(seen, [["crm_get_customer", false]]);
  });

  it("reports a refused tool call as failed", async () => {
    const seen: Array<[string, boolean]> = [];
    await handle(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "crm_get_customer", arguments: {} } },
      (name, failed) => seen.push([name, failed]),
    );
    assert.deepEqual(seen, [["crm_get_customer", true]]);
  });

  it("answers an unknown tool as invalid params", async () => {
    assert.equal(
      await errorCode({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "approve" } }),
      -32602,
    );
  });
});
