# Wake-up receiver

A dependency-free Node script that receives SimplCRM's morning wake-up
([docs/wake-up.md](../../docs/wake-up.md)) and shows where to start your agent.

It does what the docs ask of a receiver:

1. Accepts only `POST` with `Authorization: Bearer <WAKE_WEBHOOK_KEY>`, compared in
   constant time, and answers `401` otherwise.
2. Checks that `event` is `"crm_today"`.
3. Answers `202` straight away, then calls `startAgentRun(payload)`, which logs the
   date, the counts and each `accountId` with its `reason`. Replace its body with the
   call that starts your agent.

## Run it

```bash
WAKE_WEBHOOK_KEY=your-key node receiver.mjs   # listens on 127.0.0.1:8787
```

`PORT` and `HOST` change where it listens. SimplCRM calls `https://` URLs only, so put
it behind an HTTPS proxy or tunnel and set that address as `WAKE_WEBHOOK_URL`, with
`sendKey: true` in `functions/src/config.ts`.

Try it with the example body from the docs:

```bash
curl -i -X POST http://127.0.0.1:8787 \
  -H "Authorization: Bearer your-key" \
  -H "Content-Type: application/json" \
  -d '{"event":"crm_today","date":"2026-09-25","counts":{"needsYou":2,"today":1,"byReason":{"grace_period":1,"follow_up":1,"trial_ending":1}},"items":[{"accountId":"usr_8f2k","reason":"grace_period"},{"accountId":"usr_3jd9","reason":"follow_up"},{"accountId":"usr_q81m","reason":"trial_ending"}]}'
```

A good result is `HTTP/1.1 202 Accepted` and three lines in the receiver's log. A wrong
key gives `401`.

The body carries account ids and reasons only. Your agent reads names, notes and
follow-ups over MCP, behind the operator gate.
