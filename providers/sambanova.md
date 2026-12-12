# SambaNova Cloud

## What it is

Hosted inference with an OpenAI-compatible API and a small free tier. Tier B: fallback only.

## Signup

https://cloud.sambanova.ai

## Card / phone

Free tier = no payment method linked.

## Base URL(s)

| Protocol | URL |
|---|---|
| OpenAI-compatible | `https://api.sambanova.ai/v1` |

## Free models

- `gpt-oss-120b`
- `gemma-4-31B-it`

## Limits

Published, per model:

| RPM | RPD | TPD |
|---|---|---|
| 20 | 20 | 200,000 |

All models are "Preview". 20 requests a day makes this an emergency fallback only.

## How unbanned uses it

- Env var: `SAMBANOVA_API_KEY` (overrides `~/.unbanned/keys.json`).
- Tier routes:
  - `free-fast` (haiku slot): route 4, `gpt-oss-120b`
- Pin a route: `sambanova/gemma-4-31B-it`.
- Rate limiting: token buckets from the published numbers above, refined by live `x-ratelimit-remaining-*` headers.
- `unbanned doctor` probes: auth via `/models`, a 1-token chat, a streaming tool-call probe (tool support is not documented in the registry, the probe checks it), and live rate-limit headers.

## Caveats

- Evaluation terms, not production.
- 20 RPD. A single Claude Code session can use that up fast.

## Privacy note

SambaNova's data terms are not part of the registry. Read them on the SambaNova site before sending sensitive code. See [privacy](../guides/privacy.md).

## Sources

- https://docs.sambanova.ai/docs/en/models/rate-limits
- https://api.sambanova.ai/v1/models

verified: 2026-12-12
