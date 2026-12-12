<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/banner-light.png">
    <img alt="unbanned: free AI API router for Claude Code" src="assets/banner-dark.png" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Ngln01ennn/unbanned/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Ngln01ennn/unbanned/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://www.npmjs.com/package/unbanned"><img alt="npm" src="https://img.shields.io/npm/v/unbanned?style=flat-square"></a>
  <a href="LICENSE"><img alt="license MIT" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square"></a>
  <img alt="deps 0" src="https://img.shields.io/badge/deps-0-brightgreen?style=flat-square">
  <img alt="node >=20" src="https://img.shields.io/badge/node-%3E%3D20-339933?style=flat-square">
  <img alt="providers verified 2026-12-12" src="https://img.shields.io/badge/providers%20verified-2026--12--12-informational?style=flat-square">
  <img alt="platforms" src="https://img.shields.io/badge/platforms-win%20%7C%20mac%20%7C%20linux-lightgrey?style=flat-square">
  <a href="https://x.com/N01ennn"><img alt="X" src="https://img.shields.io/badge/follow-@N01ennn-000000?style=flat-square&logo=x"></a>
</p>

**Run Claude Code, Codex, Cline & OpenCode on free AI APIs. One command. Auto-failover. $0.**

unbanned is a local free-tier router. It speaks the Anthropic Messages API, OpenAI Chat Completions and OpenAI Responses on `127.0.0.1`, and forwards each request to the first healthy free provider you have a key for.

- **One command.** `npx unbanned setup` collects your keys and points Claude Code at the router.
- **Auto-failover.** A 429 on one provider moves the same request to the next one before a byte reaches your client.
- **$0.** Official free tiers only, one key per provider. Zero runtime dependencies.

## Quickstart (30 seconds)

```sh
npx unbanned setup     # paste free keys, configure Claude Code (settings.json is backed up first)
npx unbanned start     # router on 127.0.0.1:8787 + live dashboard
claude                 # in another terminal
```

Check everything first with `npx unbanned doctor` (live) or `npx unbanned doctor --dry-run` (no network).

<!-- TUI demo: assets/tui-demo.gif (TODO, record with vhs)
<p align="center"><img alt="unbanned dashboard" src="assets/tui-demo.gif" width="90%"></p>
-->

## How it works

<p align="center"><img alt="unbanned architecture" src="assets/architecture.svg" width="100%"></p>

1. Your client calls the router with a local token.
2. The model name picks a tier (`opus` -> `free-strong`, `sonnet` -> `free-balanced`, `haiku` -> `free-fast`).
3. The router tries that tier's routes in order. It skips providers without a key, routes cooling down after a 429, and routes whose published budget is used up.
4. Requests are translated (Anthropic <-> OpenAI, Responses <-> Chat) with per-provider schema cleanup, or passed through to Anthropic-native endpoints.
5. Streams are translated event by event, never buffered. Broken tool-call JSON is repaired or explained, never forwarded.

Details: [architecture](guides/architecture.md) · [failover and rate limits](guides/failover-and-rate-limits.md).

## Providers

<!-- providers:start -->
| Provider | Free models | Limits | Card | Docs |
|---|---|---|---|---|
| Google AI Studio (Gemini API) | `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash` +4 more | not published, check your dashboard | no | [gemini](providers/gemini.md) |
| Groq | `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b` | 30 RPM · 1,000 RPD · 8,000 TPM · 200,000 TPD per model | no | [groq](providers/groq.md) |
| OpenRouter (:free models) | `nvidia/nemotron-3-ultra-550b-a55b:free`, `nvidia/nemotron-3.5-super-vl:free`, `nvidia/nemotron-3.5-lightning:free` +8 more | 20 RPM; 50 RPD (1,000 with ≥ $10 credits) | no | [openrouter](providers/openrouter.md) |
| Z.ai (Zhipu) GLM Flash | `GLM-4.7-Flash`, `GLM-4.5-Flash` | not published, check your dashboard | unverified | [zai](providers/zai.md) |
| NVIDIA API Catalog (build.nvidia.com / NIM) | `nvidia/nemotron-3-ultra-550b-a55b`, `nvidia/nemotron-3.5-super-vl-120b-a12b`, `nvidia/nemotron-3.5-lightning-30b-a3b` +4 more | not published, check your dashboard | no | [nvidia](providers/nvidia.md) |
| SambaNova Cloud | `gpt-oss-120b`, `gemma-4-31B-it` | 20 RPM · 20 RPD · 200,000 TPD per model | no | [sambanova](providers/sambanova.md) |
| Cohere (trial key) | Command A, Command A Reasoning, Command R+, North Mini Code; API IDs unverified, probed by doctor | 20 RPM per model; 1,000 calls/month | no | [cohere](providers/cohere.md) |
| Cloudflare Workers AI | Small catalog models only. | 10,000 neurons/day | no | [cloudflare](providers/cloudflare.md) |
| Cerebras (free trial, card needed) | `gpt-oss-120b`, `qwen-3.8-27b`, `inkling-2-small` | trial gpt-oss-120b: 5 RPM · 30,000 uncached TPM · 1,000,000 TPD; trial qwen-3.8-27b: 300 RPM · 150,000 uncached TPM | yes (trial) | [cerebras](providers/cerebras.md) |
| Ollama (local) | your local models | your hardware | no | [ollama](providers/ollama.md) |
| LM Studio (local) | your local models | your hardware | no | [lmstudio](providers/lmstudio.md) |

_Registry verified 2026-12-12. Generated by `npm run readme:table`._
<!-- providers:end -->

Numbers come from official pages, listed with sources in [`data/providers.json`](data/providers.json). Anything marked unverified there is probed by `unbanned doctor`. Free tiers change: check your own dashboard.

## Tiers

| Tier | Claude slot | Routes, in order |
|---|---|---|
| `free-strong` | opus | Gemini `gemini-4-hydrogen` -> OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free` -> NVIDIA `moonshotai/kimi-k3.1-pro` -> Groq `openai/gpt-oss-120b` |
| `free-balanced` | sonnet | Gemini `gemini-3.8-flash` -> Groq `qwen/qwen3.8-27b` -> Z.ai `GLM-4.7-Flash` -> OpenRouter `google/gemma-4-31b-it:free` |
| `free-fast` | haiku + background | Groq `openai/gpt-oss-20b` -> Gemini `gemini-3.5-flash-lite` -> OpenRouter `nvidia/nemotron-3.5-lightning:free` -> SambaNova `gpt-oss-120b` |

Pin one route with `<provider>/<model>`, for example `groq/openai/gpt-oss-120b`. Local Ollama / LM Studio models are added as a last resort (`--local` puts them first). `unbanned models` shows live status.

## Works with

- [Claude Code](guides/claude-code.md): Anthropic Messages, configured by `unbanned setup claude`
- [Codex CLI](guides/codex.md): OpenAI Responses, `unbanned setup codex`
- [Cline](guides/cline.md): OpenAI Compatible provider
- [OpenCode](guides/opencode.md): `@ai-sdk/openai-compatible` custom provider
- [Cursor](guides/cursor.md): needs a public HTTPS tunnel, at your own risk
- [Kilo / ZooCode](guides/kilo-zoocode.md): Roo Code shut down on 15 May 2026

## Graveyard

Checked and excluded, with sources: GitHub Models (retired 30 Jul 2026), Mistral free mode (API calls return HTTP 402), Roo Code (shut down 15 May 2026), Hugging Face Inference Providers (no free credits). Full list: [graveyard](guides/graveyard.md).

## Privacy and honesty

Some free tiers use your prompts to improve their products. The Gemini API free tier says so on its pricing page. Don't send secrets or code you can't share. Keys stay on your machine and are sent only to the matching provider. Anthropic doesn't support routing Claude Code to non-Claude models. Read [DISCLAIMER.md](DISCLAIMER.md) and the [privacy guide](guides/privacy.md) before you use this.

## Commands

```text
unbanned start      [--no-tui] [--port N] [--host H] [--local] [--debug] [--show-thinking]
unbanned setup      [claude|codex|cline|opencode|cursor] [--print]
unbanned doctor     [--dry-run]
unbanned stats      [--json]
unbanned models
unbanned uninstall
```

[FAQ](guides/faq.md) · [Troubleshooting](guides/troubleshooting.md)

## Contributing

Provider facts change weekly. PRs that update `data/providers.json` need an official source URL and a `verifiedAt` date. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 N01ennn
