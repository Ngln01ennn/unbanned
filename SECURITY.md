# Security

## Reporting a vulnerability

Use GitHub's **private vulnerability reporting** on this repository (Security tab -> "Report a vulnerability"). Please don't open a public issue for security problems. You'll get an answer as soon as possible; there is no bug bounty.

## Key-handling model

- **Local only.** Keys live in `~/.unbanned/keys.json` (mode 0600 on POSIX) or in your environment variables. unbanned has no server, no telemetry and no account.
- **Sent only to the matching provider.** A Groq key goes only to Groq's base URL, and so on. The router token never leaves your machine.
- **Redacted everywhere.** Every log line passes through a redactor that removes the keys it knows plus common key shapes and auth headers.
- **Prompts are never logged** unless you start the router with `--debug`.
- **State** (`~/.unbanned/state.json`) holds only counters and cooldowns, never prompts or keys.

## Router exposure

- The router binds `127.0.0.1` by default. Other addresses need an explicit `--host`, and unbanned prints a warning.
- Every endpoint except the `HEAD /api/hello` warm-up probe requires the router token (`Authorization: Bearer` or `x-api-key`), compared in constant time.
- No CORS headers are sent, so web pages can't call the router from your browser.
- If you expose the router through a tunnel (for Cursor), anyone with the URL and the token can spend your free quotas. Stop the tunnel when you're done and rotate the token (delete `token` from `~/.unbanned/config.json` and re-run `unbanned setup`).

## If a key leaks

Revoke and recreate it at the provider first. Then clean up. Deleting a file in a new commit does not remove a key from git history.
