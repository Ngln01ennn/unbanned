# Z.ai (Zhipu) GLM Flash

## What it is

Zhipu's GLM models via the Z.ai platform. Two Flash models are free. Tier A: usable as a daily backend.

## Signup

https://z.ai/manage-apikey/apikey-list

## Card / phone

Unverified, check your dashboard. Phone or other verification may apply. `unbanned doctor` probes whether your key works.

## Base URL(s)

| Protocol | URL |
|---|---|
| OpenAI-compatible (default) | `https://api.z.ai/api/paas/v4/` |
| Anthropic Messages (opt-in) | `https://api.z.ai/api/anthropic` |

The Anthropic endpoint is documented for the GLM Coding Plan. Free-key access to it is unverified, check your dashboard. unbanned defaults to the OpenAI endpoint and uses the Anthropic one only if you opt in with `"nativeAnthropic": { "zai": true }` in `~/.unbanned/config.json`. `unbanned doctor` probes it first.

## Free models

- `GLM-4.7-Flash`
- `GLM-4.5-Flash`

## Limits

Not published. Check your dashboard.

No numeric limits are published. Concurrency varies by user/plan. Error 1302 means rate limited.

## How unbanned uses it

- Env var: `ZAI_API_KEY` (overrides `~/.unbanned/keys.json`).
- Tier routes:
  - `free-balanced` (sonnet slot): route 3, `GLM-4.7-Flash`
- Pin a route: `zai/GLM-4.5-Flash`.
- Rate limiting: no pre-emptive token bucket. Error 1302 is treated exactly like a 429 (cooldown, then the next route).
- `unbanned doctor` probes: auth via `/models`, a 1-token chat, a streaming tool-call probe (function calling is documented, the probe confirms it), and live rate-limit headers.

## Caveats

- Other Z.ai models show "Limited-time Free" only for cached-input storage, not for the models themselves. They are not free.
- Anthropic endpoint access with a free key is unverified (see above).

## Privacy note

Z.ai's data terms are not part of the registry. Read them on the Z.ai site before sending sensitive code. See [privacy](../guides/privacy.md).

## Sources

- https://docs.z.ai/guides/overview/pricing
- https://docs.z.ai/guides/overview/quick-start
- https://docs.z.ai/devpack/tool/claude

verified: 2026-12-12
