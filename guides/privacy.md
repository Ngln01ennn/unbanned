# Privacy

Free is paid for somehow. Sometimes with your prompts.

## Gemini free tier

The Gemini API pricing page says free-tier prompts are "Used to improve our products: Yes". Gemini is the first route in `free-strong` and `free-balanced`.

If that is not acceptable:

- remove the Gemini key (or unset `GEMINI_API_KEY`), and its routes are skipped, or
- pin a different route with `provider/model`, or
- run a local model ([Ollama](../providers/ollama.md), [LM Studio](../providers/lmstudio.md)) with `unbanned start --local`.

## Rules of thumb

- Do not send secrets, credentials or keys in prompts.
- Do not send code you are not allowed to share, such as client or employer code under NDA.
- Read each provider's data terms. They are linked from the [provider pages](../providers/gemini.md). Only Gemini's training statement is recorded in the registry.
- Local runtimes keep everything on your machine.

## What unbanned does with your data

- Keys stay local, in `~/.unbanned/keys.json` (mode 0600 on POSIX) or your environment variables.
- Each key is sent only to its matching provider.
- Keys are redacted in every log line.
- Prompts are never logged unless you run `unbanned start --debug`.
- The router binds `127.0.0.1` and requires the router token.
- `setup claude` sets `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, which turns off Claude Code telemetry, auto-updates and error reporting.

## Exposing the router

Cursor needs a public URL. Exposing the router (`--host 0.0.0.0`, a tunnel) is at your own risk. See [Cursor](cursor.md).

See also the [disclaimer](../DISCLAIMER.md).
