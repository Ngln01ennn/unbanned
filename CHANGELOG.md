# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-12

### Added

- Local router on `127.0.0.1:8787` with token auth: Anthropic Messages (`/v1/messages`, `count_tokens`, `/v1/models`, `HEAD /api/hello`), OpenAI Chat Completions and OpenAI Responses.
- Anthropic <-> OpenAI translation with a stateful SSE stream translator, per-provider schema sanitizer and tool-JSON repair.
- Responses <-> Chat bridge for Codex CLI and Cursor agent payloads.
- Anthropic-native passthrough for OpenRouter, Ollama and LM Studio (Z.ai opt-in).
- Tier routing (`free-strong`, `free-balanced`, `free-fast`) with ordered failover, cooldowns, a circuit breaker and token buckets from published limits only.
- Commands: `setup` (key wizard + Claude Code / Codex / Cline / OpenCode / Cursor), `start` (live dashboard), `doctor` (live probes and `--dry-run`), `stats`, `models`, `uninstall`.
- Provider registry verified on 2026-12-12: 9 cloud providers, 2 local runtimes, graveyard with sources.
