## What this changes

<!-- One or two sentences: what and why. Link the issue if there is one. -->

## How to check it

<!-- Commands you ran, or what a reviewer should click. -->

## Checklist

- [ ] The checks for every package I touched pass locally (see CONTRIBUTING.md):
      `functions`: `npm run typecheck`, `npm run lint`, `npm test`;
      `web`: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build:fixture`;
      `site`: `npm run check`.
- [ ] New or changed behaviour has tests beside the code.
- [ ] Domain modules receive their dependencies (config, clock, stores) by injection.
- [ ] `functions/src/crm/api-types.ts` and `web/src/lib/types.ts` still match, if the API changed.
- [ ] No secrets, `.env` files or service-account keys, and no customer data in code, fixtures or logs.
- [ ] `functions/src/config.ts` still holds the example values: none of my own operator addresses, origin, project or collection names.
- [ ] Example data uses example.com, example.org or example.net.
- [ ] Docs and `CHANGELOG.md` are updated if users or forkers will notice the change.
- [ ] No em dashes or en dashes in user-facing copy.
