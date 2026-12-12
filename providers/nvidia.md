# NVIDIA API Catalog (build.nvidia.com / NIM)

## What it is

NVIDIA's hosted NIM catalog with an OpenAI-compatible API. Free "for prototyping" for NVIDIA Developer Program members. Tier A, partly verified.

## Signup

https://build.nvidia.com

## Card / phone

No card. A free NVIDIA Developer Program account is required. Phone requirement is unverified, check your dashboard.

## Base URL(s)

| Protocol | URL |
|---|---|
| OpenAI-compatible | `https://integrate.api.nvidia.com/v1` |

## Free models

- `nvidia/nemotron-3-ultra-550b-a55b`
- `nvidia/nemotron-3.5-super-vl-120b-a12b`
- `nvidia/nemotron-3.5-lightning-30b-a3b`
- `moonshotai/kimi-k3.1-pro`
- `z-ai/glm-5.3-flash`
- `minimaxai/minimax-m3.1-flash`
- `mistralai/mistral-large-4-1t-a52b`

Note: "33 models in the live /v1/models list on 2026-12-12; the above are highlights."

## Limits

Not published. Check your dashboard.

Free "for prototyping" for Developer Program members (NIM FAQ). No credit system since Sep 2025. Per-model limits are unpublished.

A figure of about 40 RPM circulates in a third-party report. It is unofficial and unverified. Do not plan around it. `unbanned doctor` prints whatever rate-limit headers your key actually returns.

## How unbanned uses it

- Env var: `NVIDIA_API_KEY` (overrides `~/.unbanned/keys.json`).
- Tier routes:
  - `free-strong` (opus slot): route 3, `moonshotai/kimi-k3.1-pro`
- Pin a route: `nvidia/nvidia/nemotron-3-ultra-550b-a55b` (provider prefix, then the full model ID).
- Rate limiting: no pre-emptive token bucket. The router reacts to 429s only.
- `unbanned doctor` probes: auth via `/models`, a 1-token chat, a streaming tool-call probe (tool support varies per model), and live rate-limit headers.

## Caveats

- Prototyping-only terms. Not for production.
- NVIDIA explicitly warns against duplicate accounts. One account, one key.
- Tool calling and streaming are per model. Run the doctor probe before relying on a model.

## Privacy note

NVIDIA's data terms are not part of the registry. Read them on the NVIDIA site before sending sensitive code. See [privacy](../guides/privacy.md).

## Sources

- https://integrate.api.nvidia.com/v1/models
- https://docs.api.nvidia.com/nim/docs/product

verified: 2026-12-12
