# Cerebras

## What it is

Very fast hosted inference with an OpenAI-compatible API. Label: free trial, card needed. Not free. Tier B, partly verified.

## Signup

https://cloud.cerebras.ai

## Card / phone

Card required to get the one-time $5 promo credit. The credit expires in 30 days. No auto-charge.

## Base URL(s)

| Protocol | URL |
|---|---|
| OpenAI-compatible | `https://api.cerebras.ai/v1` |

## Free models

Trial models:

- `gpt-oss-120b`
- `qwen-3.8-27b`
- `inkling-2-small`

Note: "inkling-2-small is eval until 13 Jan 2027."

## Limits

Published, trial values:

| Model | RPM | Uncached TPM | Daily |
|---|---|---|---|
| `gpt-oss-120b` | 5 | 30,000 | 1,000,000 TPD |
| `qwen-3.8-27b` | 300 | 150,000 | no daily cap |

No trial limits are listed in the registry for `inkling-2-small`.

Cerebras estimates TPM from `max_tokens`. unbanned clamps `max_tokens`.

## How unbanned uses it

- Env var: `CEREBRAS_API_KEY` (overrides `~/.unbanned/keys.json`).
- Tier routes: none. Cerebras is not in any default tier.
- Use it by pinning a route: `cerebras/qwen-3.8-27b`.
- Rate limiting: token buckets from the trial values above.
- `unbanned doctor` probes: auth via `/models`, a 1-token chat, a streaming tool-call probe, and live rate-limit headers.

## Caveats

- Not "free". It is a trial credit that needs a card.
- Credits are revoked for duplicate accounts. One account, one key.
- Evaluation terms, not production.

## Privacy note

Cerebras' data terms are not part of the registry. Read them on the Cerebras site before sending sensitive code. See [privacy](../guides/privacy.md).

## Sources

- https://inference-docs.cerebras.ai/support/rate-limits
- https://www.cerebras.ai/pricing

verified: 2026-12-12
