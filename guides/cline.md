# Cline

Cline connects through its "OpenAI Compatible" provider. unbanned serves `POST /v1/chat/completions`.

## Setup

~~~sh
npx unbanned setup          # keys + router token
npx unbanned setup cline    # prints the values below
npx unbanned start
~~~

In Cline settings:

| Field | Value |
|---|---|
| API Provider | OpenAI Compatible |
| Base URL | `http://127.0.0.1:8787/v1` |
| API Key | your router token (from `~/.unbanned/config.json`) |
| Model ID | `free-balanced` |

## Models

- `free-strong`, `free-balanced`, `free-fast`: tier aliases.
- `provider/model`: pin one route, e.g. `groq/openai/gpt-oss-120b`.
- Unknown names go to `free-balanced`.

`unbanned models` lists every route and its status.

## Related

- [Kilo / ZooCode](kilo-zoocode.md) (same setup)
- [Troubleshooting](troubleshooting.md)
