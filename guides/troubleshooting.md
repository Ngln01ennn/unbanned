# Troubleshooting

Start here:

~~~sh
unbanned doctor            # live checks per configured provider
unbanned doctor --dry-run  # no network: registry, config, token, settings paths
unbanned models            # routes, keys, cooldowns
unbanned start --debug     # verbose logs, including prompt bodies
~~~

`doctor` runs, per provider: auth via `/models`, a 1-token chat, a streaming tool-call probe, and a print of live rate-limit headers. Exit code 0 if all green, 1 otherwise.

## 401 from the router

Token mismatch. The client is not sending the token stored in `~/.unbanned/config.json`.

- Claude Code: `ANTHROPIC_AUTH_TOKEN` in `~/.claude/settings.json` must equal the router token. Re-run `unbanned setup claude`.
- Codex / OpenCode: export `UNBANNED_TOKEN` with the router token in the shell that starts the client.
- Cline / Cursor: paste the router token into the API key field.

Not to be confused with a provider rejecting your provider key. That shows up as red in `unbanned doctor`.

## 529 overloaded_error: all routes exhausted

Every route in the tier is in cooldown, open-circuit, or has no key. The response carries `retry-after` = min(soonest cooldown, 60) seconds.

- `unbanned models` shows which routes are cooling down and for how long.
- Add keys for more providers to get more failover headroom.
- Configure a local model and use `--local` for a no-limit fallback.

See [failover and rate limits](failover-and-rate-limits.md).

## Claude Code stalls

1. Run `unbanned doctor`. A provider that passes auth but fails the streaming tool-call probe can hang agent loops.
2. Check the TUI for routes stuck in cooldown or circuit open.
3. Make sure the router is running and `ANTHROPIC_BASE_URL` is `http://127.0.0.1:8787` with no `/v1`.
4. Retry with `unbanned start --debug` to see what the upstream returns.

## Tool-call JSON errors

Some providers stream broken tool-call JSON. For providers without reliable streaming tool JSON, unbanned accumulates the arguments and repairs them (markdown fences, trailing commas, unbalanced braces/brackets/strings, double-encoded strings, empty -> `{}`).

If repair fails, the client never gets invalid JSON. Instead, it gets a text block explaining the malformed tool call, and the turn ends with `stop_reason: end_turn`. Ask again, or pin a model that passes the `doctor` tool probe.

## OpenRouter 402

A negative OpenRouter balance returns 402 even on free models. unbanned disables the route and prints a hint. Top the balance back to zero or above on OpenRouter, then restart.

## Gemini quota hit for the day

Gemini RPD resets at midnight America/Los_Angeles. The route stays in cooldown until then. Your real limits are visible only in AI Studio > Rate limits. The next routes in each tier keep serving meanwhile.

## Port already in use

Something else is on 8787.

~~~sh
unbanned start --port 8788
~~~

Then update the client: `ANTHROPIC_BASE_URL` for Claude Code, `base_url` in `~/.codex/config.toml`, or the base URL in Cline / OpenCode / Cursor.

## Restore Claude Code settings

~~~sh
unbanned uninstall
~~~

Restores the latest `~/.claude/settings.json` backup (`settings.json.unbanned-backup-<timestamp>`) or removes the env block.

## Still stuck

Open an issue at https://github.com/Ngln01ennn/unbanned with the `unbanned doctor` output. Keys are redacted, but double-check before pasting. Do not paste `--debug` logs with private prompts.
