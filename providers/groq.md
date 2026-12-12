# Groq

## What it is

Fast hosted inference with an OpenAI-compatible API. Tier A: usable as a daily backend.

## Signup

https://console.groq.com/keys

## Card / phone

Free tier needs no payment method. A card is needed only to upgrade to Developer.

## Base URL(s)

| Protocol | URL |
|---|---|
| OpenAI-compatible | `https://api.groq.com/openai/v1` |

## Free models

- `openai/gpt-oss-120b`
- `openai/gpt-oss-20b`
- `qwen/qwen3.8-27b`

## Limits

Published, per model:

| RPM | RPD | TPM | TPD |
|---|---|---|---|
| 30 | 1,000 | 8,000 | 200,000 |

Cached tokens don't count. Responses carry `x-ratelimit-*` headers and `retry-after` on 429.

The docs table is labelled oddly ("base limits for the Developer plan"). Whether these numbers apply to the free tier is unverified, check your dashboard (the account Limits page). `unbanned doctor` prints the live rate-limit headers so you can confirm.

## How unbanned uses it

- Env var: `GROQ_API_KEY` (overrides `~/.unbanned/keys.json`).
- Tier routes:
  - `free-strong` (opus slot): route 4, `openai/gpt-oss-120b`
  - `free-balanced` (sonnet slot): route 2, `qwen/qwen3.8-27b`
  - `free-fast` (haiku slot): route 1, `openai/gpt-oss-20b`
- Pin a route: `groq/openai/gpt-oss-120b`.
- Rate limiting: token buckets from the published numbers above, refined by live `x-ratelimit-remaining-*` headers.
- `unbanned doctor` probes: auth via `/models`, a 1-token chat, a streaming tool-call probe (tool use is confirmed by the probe, not assumed), and live rate-limit headers.

## Caveats

- Some OpenAI request fields return HTTP 400 on Groq. unbanned strips unsupported fields per provider.
- Streaming is documented. Tool use is checked by the doctor probe.

## Privacy note

Groq's data terms are not part of the registry. Read them on the Groq site before sending sensitive code. See [privacy](../guides/privacy.md).

## Sources

- https://console.groq.com/docs/rate-limits
- https://console.groq.com/docs/billing-faqs
- https://console.groq.com/docs/openai

verified: 2026-12-12
