# Graveyard

Providers checked and excluded. Retired, paid, client-locked or unconfirmed. Status as of 2026-12-12.

| Name | Status | Detail | Source |
|---|---|---|---|
| GitHub Models | retired | Retired 30 Jul 2026 (playground, catalog, inference API, BYOK gone). | https://docs.github.com/en/github-models |
| Mistral La Plateforme / Codestral (Free mode) | not free | Free mode has no API usage; calls fail with HTTP 402 (code 2314). | https://docs.mistral.ai |
| Hugging Face Inference Providers | not free | Free users get no monthly credits (PRO gets $2). | https://huggingface.co/docs/inference-providers/pricing |
| Ollama Cloud | not free | "Pay as you go $0" = no subscription, tokens billed; credits only on Max/Team. | https://ollama.com/pricing |
| Chutes | not free | Per-token pricing. | https://chutes.ai/pricing |
| DeepSeek | paid | Paid. Anthropic-native endpoint `https://api.deepseek.com/anthropic` (`deepseek-flash`, `deepseek-v4-pro`). Supported as paid passthrough only. | https://api-docs.deepseek.com/guides/anthropic_api |
| Moonshot / Kimi | paid | Paid. Chat Completions, Responses and Messages API; `kimi-k3.1-pro`, `kimi-k3.1-pro-highspeed`. | https://platform.kimi.ai |
| OpenCode Zen free models | client-locked | Free-tier chat models require OpenCode. Not proxied (ToS). Use OpenCode directly. | https://opencode.ai/docs/zen/ |
| Roo Code | shut down | Shut down 15 May 2026 (alternatives: Cline, ZooCode fork, Kilo). | https://github.com/RooCodeInc/Roo-Code-Docs/blob/main/docs/sunset.md |
| SiliconFlow, Kilo Gateway, Together, Fireworks | unverified | No official free-tier page confirmed; excluded from v1. | no official source |

Ollama Cloud is not the same as local [Ollama](../providers/ollama.md), which is supported. NVIDIA-hosted Kimi models on the [NVIDIA API Catalog](../providers/nvidia.md) are a separate free path.

Know a change? Open a provider-change issue with an official source URL.
