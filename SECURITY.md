# Security policy

SimplCRM reads every customer record in the Firebase project it runs in, and it lets
an approved agent read them too. Security reports are taken seriously.

## Reporting a vulnerability

Please report privately through GitHub:
[open a security advisory](https://github.com/Gauthi3r/simplCRM/security/advisories/new).

Do not open a public issue, pull request or discussion for a vulnerability. Include
what you found, how to reproduce it, and the impact you expect. You should get a first
reply within a few days. Once a fix is released, the advisory is published with credit
to you unless you prefer otherwise.

## Supported versions

Only the latest release on `main` receives security fixes.

## In scope

- The operator gate: anyone who is not an allowed, verified operator with the
  `crmAdmin` claim reaching CRM data through `crmPortalApi`.
- The MCP server (`crmMcp`): the OAuth flow (dynamic client registration, PKCE,
  tokens), the Approve step, and any way for a tool call to do more than the web app
  allows or to grant itself consent.
- Writes that break the data rules, such as editing or deleting a note.
- The wake-up webhook leaking names, emails or note text, or being sent somewhere the
  operator did not configure.
- The Stripe integration writing to Stripe, or the webhook accepting unsigned events.
- Cross-site scripting or similar issues in the web app.
- Secrets or customer data written to logs.

## Out of scope

- Your own Firebase project's configuration, security rules and IAM, beyond the
  `crm*` collection rules SimplCRM documents.
- The behaviour of the agent or model provider you connect over MCP. Your agent's
  provider sees whatever your agent reads.
- The marketing site at simplcrm.app, unless the issue affects visitors.
- Findings that need a compromised operator account or Google Cloud project.
