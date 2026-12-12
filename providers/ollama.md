# Ollama

## What it is

A local model runtime. Runs on your own GPU/CPU. Free and unlimited, bounded only by your hardware. It exposes an Anthropic Messages endpoint.

## Signup

None. Install Ollama locally and pull a model.

## Card / phone

None.

## Base URL(s)

| Protocol | URL |
|---|---|
| Anthropic Messages | `http://localhost:11434` |

Auth token: `ollama`.

## Free models

The registry lists no models. Every model you have pulled locally is yours to use. Pick one and set it in config (below).

## Limits

Not published. Check your dashboard.

There are no provider limits. Throughput depends on your machine.

## How unbanned uses it

- Env var: none. No key needed.
- Tier routes: not in the default tier lists. Ollama is appended as the last route of every tier when it is reachable and a model is set in `~/.unbanned/config.json` at `local.ollama.model`.
- `unbanned start --local` puts local runtimes first instead of last.
- Protocol: Anthropic-native passthrough. The body is forwarded nearly unchanged with only `model` rewritten. Tool-choice controls and deferred tools are stripped, because Ollama does not support them.
- `unbanned doctor` probes cover keyed cloud providers. For Ollama, check that it is running and that `local.ollama.model` matches a model you have pulled.

## Caveats

- Supports a subset of the Messages API: messages, streaming, and function calling on compatible models.
- Tool-choice controls and deferred tools are unsupported.
- Quality depends heavily on the model size you can run.

## Privacy note

Prompts stay on your machine. Nothing leaves localhost.

## Sources

- https://docs.ollama.com/api/anthropic-compatibility

verified: 2026-12-12
