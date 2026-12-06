# AI Council Bot (`ai-council-bot`)

A lightweight Telegram bot running on **Cloudflare Workers** that orchestrates a structured multi-model debate across **Grok**, **GPT**, **Claude**, and **Gemini** via OpenRouter—built to run from a phone with zero server maintenance.

Because Telegram blocks bots from talking to each other in group chats, a single Worker coordinates the full debate pipeline in parallel and delivers each round cleanly to one chat.

## How It Works

1. **Round 1 — Parallel Answers**: Sends your prompt simultaneously to 4 models (`x-ai/grok-4.7`, `openai/gpt-5.6-terra`, `anthropic/claude-sonnet-5.5`, `google/gemini-4-carbon`) using `Promise.all`.
2. **Round 2 — Peer Review**: Feeds all Round 1 responses back to every model so each AI critiques gaps, catches errors, and refines its conclusion in ≤ 5 lines.
3. **Final Synthesis**: A configurable Chair model (`CHAIR`) summarizes option trade-offs, points of disagreement, and a final recommendation.

## Commands

| Input | Mode |
|---|---|
| Any message | Full debate (4 × Round 1 → 4 × Round 2 → Chair summary) |
| `/ask <question>` | Quick mode (1 response per model, no Round 2) |
| `/models` | Show active models and chair |
| `/help` | Command overview |

## Architecture & Files

- `worker.js` — Cloudflare Worker entrypoint (`fetch`), Telegram webhook routing with `X-Telegram-Bot-Api-Secret-Token` verification, `ALLOWED_CHAT_ID` allowlist, and `ctx.waitUntil` background debate execution.
- `wrangler.toml` — Minimal Worker config (all secrets stored in Cloudflare dashboard, never in code).
- `test.mjs` — Unit tests for routing, allowlist enforcement, message splitting (`4000` chars), and full debate flow with mock models, plus optional `LIVE=1` test mode.

## Setup (Cloudflare Workers)

1. Create a Telegram bot via `@BotFather` (`/newbot`) and copy the bot token.
2. Create an OpenRouter API key at `openrouter.ai`.
3. Deploy `worker.js` as a Cloudflare Worker (`ai-council`) and add the following **Secrets** in **Settings → Variables and Secrets**:
   - `TELEGRAM_TOKEN` — Telegram bot token
   - `OPENROUTER_KEY` — OpenRouter API key
   - `WEBHOOK_SECRET` — Random secret string for webhook header verification
   - `ALLOWED_CHAT_ID` — Comma-separated allowed Telegram chat IDs
4. *(Optional)* Override `MODELS` (`Name=model_id,...`) or `CHAIR` (`model_id`) as environment variables.
5. Register the Telegram webhook:
   ```text
   https://api.telegram.org/bot<TELEGRAM_TOKEN>/setWebhook?url=<WORKER_URL>&secret_token=<WEBHOOK_SECRET>
   ```

## Local Tests

```bash
node test.mjs
LIVE=1 OPENROUTER_KEY=... node test.mjs "Your question"
```

## What's Next (Building with Grok)

Expanding the bot into a real-time crypto market assistant by pairing live derivatives data (options open interest by strike, max pain, put/call ratios from Deribit/OKX) with **Grok's real-time X search** to fact-check fast-moving market rumors against primary filings and on-chain/market data, with Grok serving as both the real-time research layer and Chair model.
