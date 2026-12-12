# OpenCode

OpenCode connects through a custom provider built on `@ai-sdk/openai-compatible`. unbanned serves `POST /v1/chat/completions`.

## Setup

~~~sh
npx unbanned setup            # keys + router token
npx unbanned setup opencode   # prints the snippet below
npx unbanned start
~~~

Add to `opencode.json`:

~~~json
{
  "provider": {
    "unbanned": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "unbanned",
      "options": {
        "baseURL": "http://127.0.0.1:8787/v1",
        "apiKey": "{env:UNBANNED_TOKEN}"
      },
      "models": {
        "free-strong": {},
        "free-balanced": {},
        "free-fast": {}
      }
    }
  }
}
~~~

Export the router token (from `~/.unbanned/config.json`):

~~~sh
export UNBANNED_TOKEN="<local-router-token>"
~~~

## OpenCode Zen

OpenCode Zen free models are client-locked: free-tier chat models require OpenCode. Use them inside OpenCode directly. Never proxy them through unbanned or anything else. That violates their terms. See the [graveyard](graveyard.md).

## Related

- [Troubleshooting](troubleshooting.md)
