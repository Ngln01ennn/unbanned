# Google AI Studio (Gemini API)

## What it is

Google's Gemini API, reached through AI Studio. It has an OpenAI-compatible endpoint, so unbanned translates to Chat Completions. Tier A: usable as a daily backend.

## Signup

https://aistudio.google.com/apikey

## Card / phone

No card for the Free tier. Some projects need verification.

## Base URL(s)

| Protocol | URL |
|---|---|
| OpenAI-compatible | `https://generativelanguage.googleapis.com/v1beta/openai/` |

## Free models

- `gemini-4-hydrogen`
- `gemini-3.8-flash`
- `gemini-3.6-flash`
- `gemini-3.5-flash-lite`
- `gemini-3.1-flash-lite`
- `gemini-3-flash-preview`
- `gemini-2.5-flash-lite`

Not free: `gemini-4-carbon`, `gemini-4-neon`, `gemini-4-argon`, `gemini-3.1-pro-preview`.

## Limits

Not published. Check your dashboard.

Per-model free RPM/TPM/RPD are not published. They are visible only in AI Studio > Rate limits. Limits are per project, not per key. RPD resets at 00:00 America/Los_Angeles.

The "1,500 RPD for Hydrogen" figure that circulates online is not official. Treat it as unverified.

## How unbanned uses it

- Env var: `GEMINI_API_KEY` (overrides `~/.unbanned/keys.json`).
- Tier routes:
  - `free-strong` (opus slot): route 1, `gemini-4-hydrogen`
  - `free-balanced` (sonnet slot): route 1, `gemini-3.8-flash`
  - `free-fast` (haiku slot): route 2, `gemini-3.5-flash-lite`
- Pin a route: `gemini/gemini-3.6-flash` (any free model ID above).
- Rate limiting: no pre-emptive token bucket, because limits are unpublished. The router reacts to 429s only. A daily quota error puts the route in cooldown until midnight America/Los_Angeles.
- `unbanned doctor` probes: auth via `/models`, a 1-token chat, a streaming tool-call probe, and live rate-limit headers. Per-model limits are unverified, so check your own AI Studio page.

## Caveats

- Reasoning cannot be turned off on Gemini 3/4.
- The schema sanitizer strips `$schema`, `additionalProperties` and unsupported `format` values from tool schemas before sending.
- Function calling and streaming are documented on the OpenAI-compatibility page.

## Privacy note

Free-tier prompts: "Used to improve our products: Yes" (Gemini API pricing page). Do not send secrets or code you are not allowed to share. See [privacy](../guides/privacy.md).

## Sources

- https://ai.google.dev/gemini-api/docs/rate-limits
- https://ai.google.dev/gemini-api/docs/pricing
- https://ai.google.dev/gemini-api/docs/openai

verified: 2026-12-12
