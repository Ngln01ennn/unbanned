# Test fixtures

Synthetic, sanitized fixtures shaped like real traffic. No real prompts, keys or account data.

- `claude-code-request.json`: a Claude Code-style `/v1/messages` request (system blocks with `cache_control`, tools with `$schema`, a tool_use / tool_result round trip, a thinking block in history).
- `*.sse`: OpenAI Chat Completions streams in the shapes providers send. The file names describe the quirk each one covers (fragmented tool arguments, whole arguments in one chunk, a repeated tool name, a usage-only final chunk).
