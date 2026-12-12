# LM Studio

## What it is

A local desktop runtime for open-weight models. Runs on your own GPU/CPU. Free and unlimited, bounded only by your hardware. It exposes an Anthropic Messages endpoint.

## Signup

None. Install LM Studio locally, load a model and start its server.

## Card / phone

None.

## Base URL(s)

| Protocol | URL |
|---|---|
| Anthropic Messages | `http://localhost:1234` |

Auth token: `lmstudio`.

## Free models

The registry lists no models. Any model you load in LM Studio is usable. Pick one and set it in config (below).

## Limits

Not published. Check your dashboard.

There are no provider limits. Throughput depends on your machine.

## How unbanned uses it

- Env var: none. No key needed.
- Tier routes: not in the default tier lists. LM Studio is appended as the last route of every tier when it is reachable and a model is set in `~/.unbanned/config.json` at `local.lmstudio.model`.
- `unbanned start --local` puts local runtimes first instead of last.
- Protocol: Anthropic-native passthrough. The body is forwarded nearly unchanged with only `model` rewritten.
- `unbanned doctor` probes cover keyed cloud providers. For LM Studio, check that its server is running and that `local.lmstudio.model` matches a loaded model.

## Caveats

- `POST /v1/messages` is supported. Tool reliability depends on the model.
- Quality depends heavily on the model size you can run.

## Privacy note

Prompts stay on your machine. Nothing leaves localhost.

## Sources

- https://lmstudio.ai/docs/developer/anthropic-compat

verified: 2026-12-12
