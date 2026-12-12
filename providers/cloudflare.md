# Cloudflare Workers AI

## What it is

Cloudflare's serverless inference, with an OpenAI-compatible endpoint and a daily free Neuron allowance. Tier B: fallback only.

## Signup

https://dash.cloudflare.com

## Card / phone

Free Workers plan.

## Base URL(s)

| Protocol | URL |
|---|---|
| OpenAI-compatible | `https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1` |

`{ACCOUNT_ID}` is your Cloudflare account ID, supplied through `CLOUDFLARE_ACCOUNT_ID`.

## Free models

The registry list is empty.

Note: "Small catalog models only."

Not free (need paid billing): `@cf/moonshotai/kimi-k2.6`, `kimi-k2.7-code`, `@cf/zai-org/glm-5.2`, `@cf/zai-org/glm-5.3`, `@cf/zai-org/glm-5.3-flash`, DeepSeek V4 variants, `inkling-2-small`.

## Limits

Published:

| Neurons per day | Reset |
|---|---|
| 10,000 | 00:00 UTC |

## How unbanned uses it

- Env vars: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (override `~/.unbanned/keys.json`).
- Tier routes: none. Cloudflare is not in any default tier.
- Use it by pinning a route: `cloudflare/<model-id>`, with a small catalog model from the Cloudflare docs.
- A daily quota error puts the route in cooldown until 00:00 UTC.
- `unbanned doctor` probes: auth via `/models`, a 1-token chat, a streaming tool-call probe (tool support is not confirmed in the registry), and live rate-limit headers.

## Caveats

- Too small for agent loops. Use it only for haiku-style work: titles, summaries.
- Larger models in the catalog are excluded from the free allowance.

## Privacy note

Cloudflare's data terms are not part of the registry. Read them on the Cloudflare site before sending sensitive code. See [privacy](../guides/privacy.md).

## Sources

- https://developers.cloudflare.com/workers-ai/platform/pricing/
- https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/

verified: 2026-12-12
