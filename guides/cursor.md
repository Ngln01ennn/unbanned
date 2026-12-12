# Cursor

Cursor can override the OpenAI base URL. unbanned accepts Chat Completions on `POST /v1/chat/completions`, and also Responses-shaped bodies (with `input`) on the same path, which it bridges.

Read this page fully before exposing anything.

## The catch

Cursor calls the override URL from its own servers, not from your machine. `127.0.0.1` is unreachable for it. You need a public HTTPS URL.

Exposing the router is at your own risk. Anyone who reaches the URL and has the token can spend your free quotas.

## Setup

~~~sh
npx unbanned setup          # keys + router token
npx unbanned setup cursor   # prints these steps
~~~

1. Start the router. It binds `127.0.0.1` by default. A tunnel running on the same machine can reach that.

   ~~~sh
   npx unbanned start
   ~~~

   Use `--host 0.0.0.0` only if you understand the risk: it listens on every interface.

2. Optional: open a tunnel.

   ~~~sh
   cloudflared tunnel --url http://127.0.0.1:8787
   ~~~

   Note the public HTTPS URL it prints.

3. In Cursor: Settings -> Models -> Override OpenAI Base URL. Set it to the tunnel URL plus `/v1`.
4. Set the OpenAI API key field to your router token (from `~/.unbanned/config.json`). The token is mandatory.
5. Add a model named `free-balanced` (or `free-strong` / `free-fast`).

## Agent mode

Cursor agent mode is reported to send Responses-shaped payloads to the override URL. unbanned accepts both shapes. The exact agent-mode payload shape on current Cursor versions is unverified, check your setup. Cursor also gates custom keys by mode and model.

## Stop exposing

Close the tunnel when you are done. Restart without `--host` to go back to `127.0.0.1` only.

## Related

- [Privacy](privacy.md)
- [Troubleshooting](troubleshooting.md)
- [Disclaimer](../DISCLAIMER.md)
