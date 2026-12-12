# Kilo / ZooCode (Roo Code alternatives)

Roo Code shut down on 15 May 2026. Source: https://github.com/RooCodeInc/Roo-Code-Docs/blob/main/docs/sunset.md

Alternatives:

- [Cline](cline.md)
- ZooCode (a Roo Code fork)
- Kilo

## Setup

Configure ZooCode or Kilo the same way as Cline: an OpenAI-compatible provider.

| Field | Value |
|---|---|
| Provider | OpenAI Compatible |
| Base URL | `http://127.0.0.1:8787/v1` |
| API Key | your router token (from `~/.unbanned/config.json`) |
| Model | `free-balanced` |

Start the router first:

~~~sh
npx unbanned start
~~~

`unbanned setup cline` prints the same values.

Kilo Gateway is not an unbanned backend. No official free-tier page was confirmed for it, so it is excluded from v1. See the [graveyard](graveyard.md).

## Related

- [Graveyard](graveyard.md)
- [Troubleshooting](troubleshooting.md)
