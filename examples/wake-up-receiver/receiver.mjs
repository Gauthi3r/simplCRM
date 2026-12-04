// A minimal receiver for SimplCRM's morning wake-up (docs/wake-up.md).
// No dependencies: node receiver.mjs, with WAKE_WEBHOOK_KEY set to the same
// value as the Firebase secret. Put it behind HTTPS; SimplCRM calls https:// only.

import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

const KEY = process.env.WAKE_WEBHOOK_KEY ?? "";
const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "127.0.0.1"; // Behind your HTTPS proxy.
const MAX_BODY = 64 * 1024; // At most 50 items of ids and reasons: small.

if (KEY.trim() === "") {
  console.error("Set WAKE_WEBHOOK_KEY to the key SimplCRM sends.");
  process.exit(1);
}

/** Constant-time comparison. Hashing first gives both sides the same length. */
function sameKey(header) {
  const sent = header?.startsWith("Bearer ") ? header.slice(7) : "";
  const digest = (value) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(sent), digest(KEY));
}

/** Where a builder starts their agent run. Return quickly; do the work later. */
async function startAgentRun(payload) {
  // For example: call your agent platform's trigger with the prompt in
  // docs/wake-up.md and `payload` in it. The agent reads names, notes and
  // follow-ups itself over MCP; this body carries account ids and reasons only.
  console.log(`Wake-up for ${payload.date}: ${payload.counts.needsYou} need you, ${payload.counts.today} today`);
  for (const item of payload.items) console.log(`  ${item.reason}  ${item.accountId}`);
}

const server = createServer((request, response) => {
  const reply = (status, text) => response.writeHead(status, { "content-type": "text/plain" }).end(text);

  if (request.method !== "POST") return reply(405, "POST only");
  if (!sameKey(request.headers.authorization)) return reply(401, "Unauthorised");

  let body = "";
  request.on("data", (chunk) => {
    body += chunk;
    if (body.length > MAX_BODY) request.destroy();
  });
  request.on("end", () => {
    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      return reply(400, "Not JSON");
    }
    if (payload?.event !== "crm_today" || !Array.isArray(payload.items)) {
      return reply(400, "Not a SimplCRM wake-up");
    }

    // Answer first: SimplCRM waits 15 seconds, and a timeout is recorded as
    // `unknown` and never retried.
    reply(202, "Accepted");
    startAgentRun(payload).catch((error) => console.error("Agent run failed to start:", error));
  });
});

server.listen(PORT, HOST, () => console.log(`Listening for the wake-up on ${HOST}:${PORT}`));
