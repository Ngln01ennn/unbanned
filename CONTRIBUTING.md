# Contributing

Thanks for helping keep unbanned honest. The registry is the product: every number in it must be true and sourced.

## Add or change a provider

1. Edit [`data/providers.json`](data/providers.json).
2. Every changed fact needs an **official source URL** (the provider's own docs, pricing page or live API) in `sources`, and an updated `verifiedAt` (YYYY-MM-DD).
3. **No unverified numbers.** If a limit isn't published, set `"published": false` and explain in `note`. Third-party blog posts and forum numbers don't count; mark them UNVERIFIED if you mention them at all.
4. Tier routes in `tiers` may only point at models listed in that provider's `freeModels`.
5. Update the provider page in [`providers/`](providers/) and regenerate the README table: `npm run readme:table`.
6. Run the checks below. The schema test (`tests/registry.schema.test.ts`) must pass.

Use the "Provider change" issue template if you only want to report a change.

## Rules

- Official free tiers only. One key per provider. No multi-account pooling, key rotation across accounts, leaked keys or web-UI scraping. PRs that add these will be closed.
- Don't proxy client-locked free models (for example OpenCode Zen).
- Zero runtime dependencies. Dev dependencies only: `typescript`, `@types/node`, `tsx`, `@biomejs/biome`.
- Small modules, strict TypeScript, tests with `node:test`. Translator changes need golden tests.
- No logos of third-party companies in the repo.

## Checks

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
node dist/cli.js doctor --dry-run
```

## Commit and PR

Keep PRs focused. Describe what changed and link the sources. Don't commit keys, `.env` files, `keys.json` or `state.json`.
