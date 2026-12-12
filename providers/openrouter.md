# OpenRouter (:free models)

## What it is

A model marketplace with a rotating set of `:free` models. It speaks both OpenAI Chat Completions and the Anthropic Messages API. Tier A: usable as a daily backend.

## Signup

https://openrouter.ai/keys

## Card / phone

No card to start.

## Base URL(s)

| Protocol | URL |
|---|---|
| OpenAI-compatible | `https://openrouter.ai/api/v1` |
| Anthropic Messages | `https://openrouter.ai/api` (the client appends `/v1/messages`) |

## Free models

- `nvidia/nemotron-3-ultra-550b-a55b:free`
- `nvidia/nemotron-3.5-super-vl:free`
- `nvidia/nemotron-3.5-lightning:free`
- `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`
- `google/gemma-4-31b-it:free`
- `google/gemma-4-26b-a4b-it:free`
- `meta/muse-ember-1.1:free`
- `recursive/flint-v1.1:free`
- `scaledown/toolcall:free`
- `liquid/lfm-3-1.7b:free`
- `~recursive/flint-latest:free`

Note: "11 :free models live on 2026-12-12 (the last entry is an alias), all advertising `tools` in the live /models API. List changes often; daily-check.yml diffs it."

## Limits

Published, for `:free` models:

| Condition | RPM | RPD |
|---|---|---|
| Less than $10 in credits purchased, all time | 20 | 50 |
| At least $10 in credits purchased | 20 | 1,000 |

A negative balance returns HTTP 402 even on free models.

unbanned assumes 50 RPD. If you have bought at least $10 in credits, set `"openrouterCredits10": true` in `~/.unbanned/config.json` to use the 1,000 RPD bucket.

## How unbanned uses it

- Env var: `OPENROUTER_API_KEY` (overrides `~/.unbanned/keys.json`).
- Tier routes:
  - `free-strong` (opus slot): route 2, `nvidia/nemotron-3-ultra-550b-a55b:free`
  - `free-balanced` (sonnet slot): route 4, `google/gemma-4-31b-it:free`
  - `free-fast` (haiku slot): route 3, `nvidia/nemotron-3.5-lightning:free`
- Pin a route: `openrouter/google/gemma-4-31b-it:free`.
- Protocol: Anthropic-native passthrough. The body is forwarded nearly unchanged with only `model` rewritten, still under failover and health tracking.
- Rate limiting: token buckets from the published numbers above.
- HTTP 402 disables the route and prints a hint (negative balance).
- `unbanned doctor` probes: auth via `/models`, a 1-token chat, a streaming tool-call probe, and live rate-limit headers.

## Caveats

- OpenRouter's own Claude Code guide says Claude Code is only guaranteed with the Anthropic first-party provider. Free models are not that.
- The `:free` list changes often. The repo's daily check diffs it against the registry.

## Privacy note

Each `:free` model is served by an upstream with its own data terms. Check the model page on OpenRouter before sending sensitive code. See [privacy](../guides/privacy.md).

## Sources

- https://openrouter.ai/docs/api-reference/limits
- https://openrouter.ai/api/v1/models
- https://openrouter.ai/docs/guides/guides/claude-code-integration

verified: 2026-12-12
