# Disclaimer

Read this before you use unbanned.

## Not affiliated

unbanned is an independent open-source project. It is not affiliated with, endorsed by, or sponsored by Anthropic, OpenAI, Google, or any provider listed here. Product names are used only to describe compatibility.

## Official free tiers, your own keys

unbanned uses only official free tiers, with keys you create yourself on each provider's own site.

- No leaked or shared keys.
- No account farming. One account and one key per provider, per person.
- No multi-account rotation. NVIDIA warns against duplicate accounts, and Cerebras revokes credits for them.
- No scraping of web UIs.
- No getting around paid plans. If a provider wants payment, pay it or don't use that provider.

## Anthropic's position

Anthropic says on its LLM gateway page:

> *"Anthropic doesn't endorse, maintain, or audit third-party gateway products, and doesn't support routing Claude Code to non-Claude models through any gateway."*
> Source: https://code.claude.com/docs/en/llm-gateway

When a gateway credential is active, your claude.ai subscription isn't used for those requests.

## Quality and features differ

The free models behind unbanned are not Claude. Expect differences:

- No prompt caching on most backends.
- Tool-call reliability varies by model. unbanned repairs broken tool JSON when it can and explains when it can't.
- Context windows, speed and output limits vary by provider and change without notice.

## Privacy

Some free tiers use your prompts to improve their products. The Gemini API free tier says "Used to improve our products: Yes" on its pricing page. Don't send secrets, credentials, personal data, or code you aren't allowed to share. See [guides/privacy.md](guides/privacy.md).

## Free limits change

Free limits and model lists change often. Every registry entry in [`data/providers.json`](data/providers.json) has a `verifiedAt` date and official sources, and a daily CI job flags changes. Treat every number as "true on the verified date". Check your own dashboard.

## Prototyping and evaluation terms

NVIDIA API Catalog, SambaNova and the Cerebras trial are offered for prototyping and evaluation, not production. Cohere trial keys are not for production either. Follow each provider's terms.

## No warranty

The software is provided "as is", without warranty of any kind. See [LICENSE](LICENSE). You are responsible for how you use it and for complying with every provider's terms.
