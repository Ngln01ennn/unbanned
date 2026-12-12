# Codex CLI

Codex CLI speaks the OpenAI Responses API. unbanned serves `POST /v1/responses` and bridges it to Chat Completions for free backends.

The chat wire API is no longer supported by Codex. Use `wire_api = "responses"`.

## Setup

~~~sh
npx unbanned setup          # keys + router token
npx unbanned setup codex    # writes ~/.codex/config.toml (backup first)
npx unbanned start
~~~

`unbanned setup codex --print` prints the snippet and writes nothing.

## Config written

In `~/.codex/config.toml`:

~~~toml
model_provider = "unbanned"
model = "free-balanced"

[model_providers.unbanned]
name = "unbanned"
base_url = "http://127.0.0.1:8787/v1"
wire_api = "responses"
env_key = "UNBANNED_TOKEN"
~~~

## Export the token

Codex reads the key from `UNBANNED_TOKEN`. Set it to the router token stored in `~/.unbanned/config.json`.

~~~sh
# bash / zsh
export UNBANNED_TOKEN="<local-router-token>"
~~~

~~~powershell
# PowerShell
$env:UNBANNED_TOKEN = "<local-router-token>"
~~~

Put it in your shell profile so new terminals pick it up.

## Models

- `free-strong`, `free-balanced`, `free-fast`: tier aliases.
- `provider/model`: pin one route, e.g. `groq/openai/gpt-oss-120b`.
- Unknown names go to `free-balanced`.

## Notes

- Project-local config can't set `openai_base_url`. Use the user-level `~/.codex/config.toml`.
- The router requires the token. A missing or wrong `UNBANNED_TOKEN` gives 401.

## Related

- [Architecture](architecture.md)
- [Troubleshooting](troubleshooting.md)
