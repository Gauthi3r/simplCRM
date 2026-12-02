/**
 * The last check before the portal navigates away with an authorization code.
 * Attacker-authored by assumption, like `sanitizeReturnPath`: add the payload
 * here before touching the check.
 */

import { describe, expect, it } from "vitest";

import { describeReturnAddress, safeExternalRedirect } from "@/lib/external-redirect";

const CLAUDE = "https://claude.ai";

describe("safeExternalRedirect", () => {
  const REJECTED: ReadonlyArray<[unknown, string, string]> = [
    ["javascript:alert(document.cookie)", "null", "script scheme"],
    ["JaVaScRiPt:alert(1)", "null", "script scheme, mixed case"],
    ["data:text/html,<script>alert(1)</script>", "null", "data scheme"],
    ["vbscript:msgbox(1)", "null", "vbscript scheme"],
    ["file:///etc/passwd", "file://", "file scheme, even if the server named it"],
    ["http://evil.example/callback?code=x", "http://evil.example", "plain http to a public host"],
    ["http://localhost.evil.example/callback", "http://localhost.evil.example", "loopback name as a subdomain"],
    ["https://claude.ai@evil.example/", CLAUDE, "userinfo"],
    ["https://user:pass@claude.ai/", CLAUDE, "credentials"],
    ["//evil.example/callback", CLAUDE, "protocol-relative"],
    ["/today", CLAUDE, "relative"],
    ["https://claude.ai/\\@evil.example", CLAUDE, "backslash"],
    ["https://claude.ai/\r\nSet-Cookie: x", CLAUDE, "CRLF"],
    ["https://claude.ai/\tcallback", CLAUDE, "tab the parser would drop"],
    ["", CLAUDE, "empty"],
    [null, CLAUDE, "not a string"],
    [{ href: "https://claude.ai" }, CLAUDE, "an object"],
    ["https://evil.example/api/mcp/auth_callback?code=x", CLAUDE, "https, but not the origin shown"],
    ["https://claude.ai.evil.example/cb", CLAUDE, "lookalike host"],
    ["https://claude.ai:8443/cb", CLAUDE, "same host, another port"],
    ["http://localhost:4000/cb", "http://localhost:53682", "loopback, another port"],
    ["cursor://evil.example/oauth/callback?code=x", "cursor://anysphere.cursor-mcp", "app scheme, wrong host"],
    ["cursorx://anysphere.cursor-mcp/oauth/callback", "cursor://anysphere.cursor-mcp", "lookalike scheme"],
    ["cursor://user@anysphere.cursor-mcp/oauth/callback", "cursor://anysphere.cursor-mcp", "app scheme with userinfo"],
    ["claude://claude.ai/mcp-auth-callback/sdk?code=x", CLAUDE, "an app scheme the request did not name"],
  ];

  for (const [payload, returnsTo, reason] of REJECTED) {
    it(`refuses ${JSON.stringify(payload)} (${reason})`, () => {
      expect(safeExternalRedirect(payload, returnsTo)).toBeNull();
    });
  }

  it("accepts an address on exactly the origin the request named", () => {
    expect(safeExternalRedirect("https://claude.ai/api/mcp/auth_callback?code=a&state=b", CLAUDE)).toBe(
      "https://claude.ai/api/mcp/auth_callback?code=a&state=b",
    );
    expect(
      safeExternalRedirect(
        "https://www.cursor.com/agents/mcp/oauth/callback?code=a",
        "https://www.cursor.com",
      ),
    ).toBe("https://www.cursor.com/agents/mcp/oauth/callback?code=a");
    expect(safeExternalRedirect("http://localhost:53682/callback?code=a", "http://localhost:53682")).toBe(
      "http://localhost:53682/callback?code=a",
    );
    expect(safeExternalRedirect("http://127.0.0.1:8080/cb", "http://127.0.0.1:8080")).toBe(
      "http://127.0.0.1:8080/cb",
    );
    expect(safeExternalRedirect("http://[::1]:3000/cb", "http://[::1]:3000")).toBe("http://[::1]:3000/cb");
  });

  it("accepts an app's own scheme the server allowed, with no list of schemes here", () => {
    expect(
      safeExternalRedirect(
        "cursor://anysphere.cursor-mcp/oauth/callback?code=a&state=b",
        "cursor://anysphere.cursor-mcp",
      ),
    ).toBe("cursor://anysphere.cursor-mcp/oauth/callback?code=a&state=b");
    expect(
      safeExternalRedirect("com.example.agent://callback/oauth?code=a", "com.example.agent://callback"),
    ).toBe("com.example.agent://callback/oauth?code=a");
  });
});

describe("describeReturnAddress", () => {
  it("names the app the server classified, by host", () => {
    expect(describeReturnAddress("https://claude.ai", "claude")).toEqual({
      host: "claude.ai",
      label: "Claude",
      warning: null,
    });
    expect(describeReturnAddress("https://www.cursor.com", "cursor")).toEqual({
      host: "www.cursor.com",
      label: "Cursor",
      warning: null,
    });
    expect(describeReturnAddress("http://localhost:53682", "loopback")).toEqual({
      host: "localhost:53682",
      label: "An app on this computer",
      warning: null,
    });
  });

  it("shows a configured app scheme with its scheme, and warns that only the configuration allows it", () => {
    const described = describeReturnAddress("cursor://anysphere.cursor-mcp", "configured");
    expect(described).toMatchObject({
      host: "cursor://anysphere.cursor-mcp",
      label: "An app your CRM's configuration allows",
    });
    expect(described.warning).toMatch(/added in your CRM's configuration/);
  });

  it("flags an address it cannot read", () => {
    expect(describeReturnAddress("not a url", "claude").warning).toMatch(/does not normally send approvals/);
  });
});
