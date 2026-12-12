# Cohere (trial key)

## What it is

Cohere's models through its OpenAI Compatibility API, on a free trial key. Tier B: fallback only.

## Signup

https://dashboard.cohere.com/api-keys

## Card / phone

Trial key is free.

## Base URL(s)

| Protocol | URL |
|---|---|
| OpenAI-compatible | `https://api.cohere.ai/compatibility/v1` |

## Free models

The registry list is empty.

Note: "Command A, Command A Reasoning, Command R+, North Mini Code — exact API IDs UNVERIFIED; resolve via the models page / doctor before shipping defaults."

Exact model IDs are unverified, check your dashboard. `unbanned doctor` lists what your key can see via `/models`.

## Limits

Published:

| RPM per model | Calls per month |
|---|---|
| 20 | 1,000 |

## How unbanned uses it

- Env var: `COHERE_API_KEY` (overrides `~/.unbanned/keys.json`).
- Tier routes: none. Cohere is not in any default tier.
- Use it by pinning a route: `cohere/<model-id>`, with an ID you confirmed through `unbanned doctor` or the Cohere models page.
- Rate limiting: token buckets from the published numbers above.
- `unbanned doctor` probes: auth via `/models`, a 1-token chat, a streaming tool-call probe, and live rate-limit headers.

## Caveats

- Trial keys are not for production.
- 1,000 calls per month is a hard ceiling for agent loops.
- The Compatibility API supports streaming and tool use.

## Privacy note

Cohere's data terms are not part of the registry. Read them on the Cohere site before sending sensitive code. See [privacy](../guides/privacy.md).

## Sources

- https://docs.cohere.com/docs/rate-limits
- https://docs.cohere.com/docs/compatibility-api

verified: 2026-12-12
