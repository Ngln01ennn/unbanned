# Failover and rate limits

Free tiers run out. unbanned keeps going by trying the next route, and remembers which routes are tired.

## Route order

Each tier is an ordered list of `(provider, model)` routes from `data/providers.json`:

| Tier | Slot | Routes, in order |
|---|---|---|
| `free-strong` | opus | Gemini `gemini-4-hydrogen` -> OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free` -> NVIDIA `moonshotai/kimi-k3.1-pro` -> Groq `openai/gpt-oss-120b` |
| `free-balanced` | sonnet | Gemini `gemini-3.8-flash` -> Groq `qwen/qwen3.8-27b` -> Z.ai `GLM-4.7-Flash` -> OpenRouter `google/gemma-4-31b-it:free` |
| `free-fast` | haiku + background | Groq `openai/gpt-oss-20b` -> Gemini `gemini-3.5-flash-lite` -> OpenRouter `nvidia/nemotron-3.5-lightning:free` -> SambaNova `gpt-oss-120b` |

- Routes whose provider has no key are skipped.
- Local runtimes ([Ollama](../providers/ollama.md), [LM Studio](../providers/lmstudio.md)) are appended last if reachable and a local model is configured in `~/.unbanned/config.json` (`local.ollama.model` / `local.lmstudio.model`).
- `unbanned start --local` puts local runtimes first.
- A route is skipped pre-flight if the estimated input exceeds its known TPM or context.

## Token buckets

Buckets are built only from published limits, refined by live `x-ratelimit-remaining-*` headers.

| Provider | Published limit |
|---|---|
| [Groq](../providers/groq.md) | 30 RPM, 1,000 RPD, 8,000 TPM, 200,000 TPD per model |
| [OpenRouter](../providers/openrouter.md) `:free` | 20 RPM; 50 RPD, or 1,000 RPD with config `openrouterCredits10: true` (at least $10 in credits purchased) |
| [SambaNova](../providers/sambanova.md) | 20 RPM, 20 RPD, 200,000 TPD per model |
| [Cohere](../providers/cohere.md) | 20 RPM per model, 1,000 calls per month |
| [Cerebras](../providers/cerebras.md) trial | `gpt-oss-120b`: 5 RPM, 30,000 uncached TPM, 1,000,000 TPD; `qwen-3.8-27b`: 300 RPM, 150,000 uncached TPM, no daily cap |
| [Cloudflare](../providers/cloudflare.md) | 10,000 Neurons per day, reset 00:00 UTC |

Unpublished limits ([Gemini](../providers/gemini.md), [Z.ai](../providers/zai.md), [NVIDIA](../providers/nvidia.md)) get no pre-emptive bucket. The router reacts to 429s only. Unofficial figures floating around (such as "1,500 RPD" for Gemini or "~40 RPM" for NVIDIA) are not used.

## Error handling

| Upstream result | What unbanned does |
|---|---|
| 429, or Z.ai error 1302 | Cooldown = `retry-after` if present, else 15 s, 30 s, 60 s ... capped at 15 min. Then the next route in the same request, but only if no bytes were streamed to the client yet. |
| 5xx, timeout, ECONNRESET | 10-30 s cooldown. Circuit breaker opens after 3 consecutive failures. Half-open probe after 60 s. |
| 402 or daily quota exhausted | Cooldown until reset: Gemini at midnight America/Los_Angeles, Cloudflare at 00:00 UTC, otherwise 1 h. |
| OpenRouter 402 | Negative balance (even on free models). Route disabled, hint printed. |
| 400 schema error | One retry on the same route in safe mode (maximum sanitizer, no images, no strict), then fail over. |
| All routes exhausted | HTTP 529 `overloaded_error` with `retry-after` = min(soonest cooldown, 60). |

## Retry-after to clients

`retry-after` is always integer seconds, capped at 60. Above 60, Claude Code stops retrying, so the router absorbs long cooldowns itself.

## Mid-stream failures

Providers cannot be switched after bytes were sent. The router emits `event: error` with `overloaded_error` and ends the stream. The failed route is now in cooldown, so the client's own retry lands on the next route.

## Timeouts

60 s to first byte, 600 s total.

## State

Cooldowns and daily counters persist to `~/.unbanned/state.json`. A restart does not hammer an exhausted key.

Check live status with `unbanned models` (key and cooldown per route) or the TUI from `unbanned start`.

## One key per provider

No multi-account rotation. NVIDIA and Cerebras explicitly prohibit duplicate accounts. Failover across providers is the whole strategy.
