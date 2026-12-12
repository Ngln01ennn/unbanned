# Architecture

![unbanned architecture](../assets/architecture.svg)

unbanned is a single local process. Node >= 20, zero runtime dependencies: `node:http`, global `fetch`, web streams. It binds `127.0.0.1:8787` by default.

## Endpoints

| Method | Path | Client |
|---|---|---|
| POST | `/v1/messages` | Claude Code (Anthropic Messages, stream + non-stream) |
| POST | `/v1/messages/count_tokens` | local estimate, `{"input_tokens": N}` |
| HEAD | `/api/hello` | warm-up probe, returns 200 |
| GET | `/v1/models` | tier aliases + concrete `provider/model` routes |
| POST | `/v1/chat/completions` | Cline, OpenCode, Cursor |
| POST | `/v1/responses` | Codex CLI, Cursor agent payloads |

Routes match on path only. The query string is ignored (`/v1/messages?beta=true`). Responses-shaped bodies (with `input`) sent to `/v1/chat/completions` are bridged.

## Request lifecycle

~~~
client
  -> auth            token as Authorization: Bearer <token> or x-api-key
  -> tier            model name -> free-strong / free-balanced / free-fast, or a pinned provider/model
  -> route plan      drop routes without keys, drop routes in cooldown, pre-flight budget check
  -> translate       Anthropic <-> OpenAI, or the Responses bridge; per-provider schema sanitizer
     or passthrough  Anthropic-native (OpenRouter, Ollama, LM Studio; Z.ai only opt-in)
  -> upstream        free provider
  -> stream back     translated SSE, pings, tool JSON repair
  -> health/ledger   cooldowns, circuit breaker, token counts, est. savings
~~~

### 1. Auth

Every request needs the router token from `~/.unbanned/config.json`, as `Authorization: Bearer <token>` or `x-api-key`. Constant-time compare. Wrong or missing token: 401. No CORS headers.

### 2. Tier resolution

- Name contains `opus` -> `free-strong`, `sonnet` -> `free-balanced`, `haiku` -> `free-fast`.
- Tier aliases pass through.
- `provider/model` (e.g. `groq/openai/gpt-oss-120b`) pins one route.
- Unknown names -> `free-balanced`.
- `free-fast` is upgraded to `free-balanced` when the request has more than 8 tools or more than about 12k estimated input tokens.

Default routes per tier come from `data/providers.json`. See the [provider pages](../providers/gemini.md).

### 3. Route planning

Routes are tried in order. A route is skipped when:

- its provider has no key,
- it is in cooldown or its circuit is open,
- the estimated input exceeds its known TPM or context (pre-flight budget check, saves quota).

Local runtimes are appended last if reachable and configured. `--local` puts them first. Details: [failover and rate limits](failover-and-rate-limits.md).

### 4. Translate or pass through

Most free providers speak only OpenAI Chat Completions. For those, unbanned translates:

- Anthropic -> OpenAI: system blocks joined, `tool_use` -> `tool_calls`, `tool_result` -> `tool` messages (emitted before user text from the same turn), `tool_choice` mapped, thinking history dropped, `max_tokens` clamped to the route cap, unsupported fields dropped.
- Responses -> Chat: `input` items and `instructions` mapped to chat messages, then back to Responses events.
- Schema sanitizer per provider: removes `$schema`, `strict`, `defer_loading`, `cache_control`, `eager_input_streaming`; for Gemini also `additionalProperties` and unsupported `format` values.

Anthropic-native routes skip translation. OpenRouter, Ollama and LM Studio get the body nearly unchanged with `model` rewritten (Ollama: tool-choice controls and deferred tools stripped). Z.ai's Anthropic endpoint is used only if you opt in, because free-key access is unverified.

### 5. Upstream

Timeouts: 60 s to first byte, 600 s total.

### 6. Stream translation

Anthropic SSE event order:

~~~
message_start
  (ping)*
  [content_block_start -> content_block_delta* -> content_block_stop]*
message_delta
message_stop
~~~

- Every event is flushed immediately. Buffering makes Claude Code stall.
- `ping` every ~10-15 s while the upstream is silent.
- Text is never delayed.
- Tool JSON: streamed live only for providers with reliable streaming tool JSON. For the rest, arguments are accumulated, repaired (fences, trailing commas, unbalanced braces, double encoding) and emitted in one piece before `content_block_stop`. If repair fails, a text block explains the malformed tool call and `stop_reason` is `end_turn`. Claude Code never gets invalid tool input.
- Reasoning deltas are hidden by default. `--show-thinking` emits them as thinking blocks.
- Mid-stream upstream failure: `event: error` with `overloaded_error`, then end.

OpenAI endpoints get `data: {...}` chunks and `data: [DONE]`.

### 7. Health and ledger

Each response updates the route's health: rate-limit headers, cooldowns, circuit breaker. Token counts go into the savings ledger (`unbanned stats`). State persists to `~/.unbanned/state.json`.

## Related

- [Failover and rate limits](failover-and-rate-limits.md)
- [Privacy](privacy.md)
