# Claude Code

Point Claude Code at the local router. It speaks the Anthropic Messages API, so unbanned serves `POST /v1/messages` and translates to free backends.

Read the [disclaimer](../DISCLAIMER.md) first. Anthropic does not support routing Claude Code to non-Claude models through a gateway. When a gateway credential is active, your claude.ai subscription is not used for those requests.

## Quickstart

~~~sh
npx unbanned setup          # add keys, generate the router token
npx unbanned setup claude   # write the env block into ~/.claude/settings.json
npx unbanned start          # router on 127.0.0.1:8787 + TUI
claude
~~~

Or install globally: `npm i -g unbanned`, then drop the `npx`.

## What `setup claude` does

1. Backs up `~/.claude/settings.json` to `settings.json.unbanned-backup-<timestamp>`.
2. Merges this `env` block. All other keys are preserved.

~~~json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:8787",
    "ANTHROPIC_AUTH_TOKEN": "<local-router-token>",
    "ANTHROPIC_API_KEY": "",
    "ANTHROPIC_DEFAULT_OPUS_MODEL": "free-strong",
    "ANTHROPIC_DEFAULT_SONNET_MODEL": "free-balanced",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL": "free-fast",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
    "CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS": "1",
    "CLAUDE_CODE_ATTRIBUTION_HEADER": "0",
    "CLAUDE_CODE_MAX_OUTPUT_TOKENS": "8192",
    "API_TIMEOUT_MS": "3000000"
  }
}
~~~

`unbanned setup claude --print` prints the block and writes nothing.

## Why each variable

| Variable | Value | Why |
|---|---|---|
| `ANTHROPIC_BASE_URL` | `http://127.0.0.1:8787` | No `/v1`. Claude Code appends `/v1/messages`. |
| `ANTHROPIC_AUTH_TOKEN` | router token | Sent as `Authorization: Bearer`. The router rejects anything else with 401. |
| `ANTHROPIC_API_KEY` | empty | A non-empty value would override the subscription. Leave it empty. |
| `ANTHROPIC_DEFAULT_OPUS_MODEL` | `free-strong` | The opus alias resolves to the strong tier. |
| `ANTHROPIC_DEFAULT_SONNET_MODEL` | `free-balanced` | The sonnet alias resolves to the balanced tier. |
| `ANTHROPIC_DEFAULT_HAIKU_MODEL` | `free-fast` | The haiku alias and background tasks use the fast tier. |
| `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` | `1` | No telemetry, auto-updates, error reporting. |
| `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` | `1` | Strips pre-release beta headers and paired body fields. Fewer exotic fields to translate. |
| `CLAUDE_CODE_ATTRIBUTION_HEADER` | `0` | Keeps the attribution block out of the system prompt sent to non-Anthropic upstreams. |
| `CLAUDE_CODE_MAX_OUTPUT_TOKENS` | `8192` | Matches real backend caps. Avoids 400s and TPM pre-charges. |
| `API_TIMEOUT_MS` | `3000000` | Free backends can queue. |

`ANTHROPIC_SMALL_FAST_MODEL` is deprecated and not used.

Optional: `CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY=1`. Claude Code then calls `GET /v1/models?limit=1000` (3 s timeout, no redirects) and lists the tier aliases and concrete `provider/model` routes in `/model`.

## Model names

- `opus`, `sonnet`, `haiku` (or any name containing them) map to `free-strong`, `free-balanced`, `free-fast`.
- `provider/model` pins one route, e.g. `/model groq/openai/gpt-oss-120b`.
- Unknown names go to `free-balanced`.
- `free-fast` is upgraded to `free-balanced` when a request has more than 8 tools or more than about 12k estimated input tokens.

See `unbanned models` for the live route list.

## Endpoints Claude Code hits

- `POST /v1/messages` (stream and non-stream; the `?beta=true` query is ignored)
- `POST /v1/messages/count_tokens` (local estimate)
- `HEAD /api/hello` (warm-up probe)
- `GET /v1/models` (only with model discovery on)

## Undo

~~~sh
unbanned uninstall
~~~

Restores the latest `settings.json` backup or removes the env block.

## Related

- [Architecture](architecture.md)
- [Failover and rate limits](failover-and-rate-limits.md)
- [Troubleshooting](troubleshooting.md)
