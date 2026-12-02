/**
 * The MCP protocol, as much of it as a stateless tools-only server needs.
 *
 * Streamable HTTP without sessions: each POST carries one JSON-RPC message and
 * gets one JSON response, and no request depends on an earlier one. That is
 * what lets the server live in a Cloud Function that may answer consecutive
 * requests from different instances, and it is why there is no `Mcp-Session-Id`
 * and no server-to-client stream.
 *
 * Hand-written rather than taken from `@modelcontextprotocol/sdk`: the surface
 * is four methods, and the SDK's server brings a web framework and a
 * validation stack into every cold start. The
 * SDK's own client is what `mcp-sdk.test.ts` connects with, so compatibility
 * is tested against the reference implementation rather than assumed.
 */

import type { CrmApiDependencies } from "./api";
import { callCrmTool, crmMcpInstructions, listCrmTools, type McpToolCaller } from "./mcp-tools";

/** Newest first. The first is offered to a client asking for anything else. */
export const MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;

export type McpServerInfo = {
  name: string;
  title: string;
  version: string;
  /** One or two sentences about the product, put first in the instructions. */
  productDescription: string;
  timeZone: string;
};

type JsonRpcId = string | number;

export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId | null; error: { code: number; message: string } };

export type McpMessageOutcome =
  /** A request, answered. JSON-RPC errors travel in a 200 too. */
  | { status: 200; body: JsonRpcResponse }
  /** A notification or a client's response: accepted, nothing to say. */
  | { status: 202 }
  /** Not a JSON-RPC message this server can read at all. */
  | { status: 400; body: JsonRpcResponse };

const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(message: string): McpMessageOutcome {
  return {
    status: 400,
    body: { jsonrpc: "2.0", id: null, error: { code: INVALID_REQUEST, message } },
  };
}

function answer(id: JsonRpcId, result: unknown): McpMessageOutcome {
  return { status: 200, body: { jsonrpc: "2.0", id, result } };
}

function refuse(id: JsonRpcId, code: number, message: string): McpMessageOutcome {
  return { status: 200, body: { jsonrpc: "2.0", id, error: { code, message } } };
}

export function negotiateProtocolVersion(requested: unknown): string {
  return MCP_PROTOCOL_VERSIONS.find((version) => version === requested) ?? MCP_PROTOCOL_VERSIONS[0];
}

export async function handleMcpMessage(args: {
  message: unknown;
  caller: McpToolCaller;
  now: Date;
  dependencies: CrmApiDependencies;
  serverInfo: McpServerInfo;
  /** Called once per tool call with the tool name and whether it failed. */
  onToolCall?: (name: string, failed: boolean) => void;
}): Promise<McpMessageOutcome> {
  const { message } = args;

  // JSON-RPC batches were removed from MCP in 2025-06-18, and no client this
  // server talks to sends them.
  if (Array.isArray(message)) {
    return invalid("Batched messages are not supported.");
  }
  if (!isRecord(message) || message.jsonrpc !== "2.0") {
    return invalid("Expected a JSON-RPC 2.0 message.");
  }

  const { id, method } = message;
  if (method === undefined) {
    // A response to something we sent. We send nothing, so there is nothing
    // to match it against; accepting it is what the transport requires.
    return { status: 202 };
  }
  if (typeof method !== "string") {
    return invalid("method must be a string.");
  }
  if (id === undefined) {
    // A notification (`notifications/initialized`, a cancellation). There is
    // no session to update and no work in flight to cancel.
    return { status: 202 };
  }
  if (typeof id !== "string" && typeof id !== "number") {
    return invalid("id must be a string or a number.");
  }

  const params = message.params === undefined ? {} : message.params;
  if (!isRecord(params)) {
    return refuse(id, INVALID_PARAMS, "params must be an object.");
  }

  try {
    switch (method) {
      case "initialize":
        return answer(id, {
          protocolVersion: negotiateProtocolVersion(params.protocolVersion),
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: args.serverInfo.name, title: args.serverInfo.title, version: args.serverInfo.version },
          instructions: crmMcpInstructions(args.serverInfo),
        });
      case "ping":
        return answer(id, {});
      case "tools/list":
        // One page: the catalogue is eight tools, so a cursor is never needed.
        return answer(id, { tools: listCrmTools() });
      case "tools/call": {
        const result = await callCrmTool({
          name: params.name,
          arguments: params.arguments,
          caller: args.caller,
          now: args.now,
          dependencies: args.dependencies,
        });
        if (result === null) {
          return refuse(id, INVALID_PARAMS, `Unknown tool: ${String(params.name).slice(0, 64)}`);
        }
        args.onToolCall?.(String(params.name), result.isError === true);
        return answer(id, result);
      }
      default:
        return refuse(id, METHOD_NOT_FOUND, `Method not found: ${method.slice(0, 64)}`);
    }
  } catch {
    // `callCrmTool` already turns every failure into a tool result, so this is
    // a bug in this file. Nothing from it is fit to forward.
    return refuse(id, INTERNAL_ERROR, "Internal error.");
  }
}
