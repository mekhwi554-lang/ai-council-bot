# AI Council Bot (`ai-council-bot`)

[![test](https://github.com/mekhwi554-lang/ai-council-bot/actions/workflows/test.yml/badge.svg)](https://github.com/mekhwi554-lang/ai-council-bot/actions/workflows/test.yml)

A lightweight Telegram bot on **Cloudflare Workers** with two jobs:

1. **AI Council** — **Grok**, **GPT**, **Claude**, and **Gemini** answer the same question in parallel, review each other, and **Grok chairs** the final summary.
2. **Grok market assistant** — `/btc` turns live BTC options open interest (Deribit + OKX) into a Grok-written brief, and `/check` has Grok fact-check a fast-spreading market rumor against sources.

Built and run entirely from a phone: no server, no database, one OpenRouter key.

```mermaid
flowchart LR
  TG[Telegram chat] -->|webhook + secret header| W[Cloudflare Worker]
  W -->|any message| C[Council: 4 models x 2 rounds]
  C --> G1[Grok chair summary]
  W -->|/btc| M[market.js: Deribit + OKX open interest]
  M --> G2[Grok brief]
  W -->|/check claim| G3[Grok + web search]
  W -->|daily cron| M
  G1 & G2 & G3 --> TG
```

## Commands

| Input | What happens |
|---|---|
| Any message | Full debate: 4 × Round 1 → 4 × Round 2 → Grok chair summary |
| `/ask <question>` | Quick mode: one answer per model, no Round 2 |
| `/btc` | Live BTC options map (put/call walls, max pain, put/call ratio) + Grok brief |
| `/check <claim>` | Grok searches the web and returns confirmed / partly confirmed / unconfirmed / false, with sources |
| TradingView alert | `POST /tv?key=<TV_SECRET>` (alert webhook URL): the alert message is forwarded to every allowed chat within about a second |
| `/models` | Show active models and chair |
| `/help` | Command overview |

See [docs/sample-output.md](docs/sample-output.md) for an unedited live run of `/btc` and `/check`.

<img src="docs/demo-btc.png" width="49%" alt="/btc live output"> <img src="docs/demo-check.png" width="49%" alt="/check live output">

## How the council works

1. **Round 1 — parallel answers:** the prompt goes to `x-ai/grok-4.7`, `openai/gpt-5.6-terra`, `anthropic/claude-sonnet-5.5`, and `google/gemini-4-carbon` at once (`Promise.all`).
2. **Round 2 — peer review:** every model sees all Round 1 answers, points out errors or gaps, and revises its conclusion in ≤ 5 lines.
3. **Chair synthesis:** Grok (`CHAIR`, default `x-ai/grok-4.7`) summarizes trade-offs, disagreements, and a recommendation.

Models answer in the language of the question.

## How the market assistant works

- `market.js` pulls public, keyless endpoints: Deribit `get_book_summary_by_currency` (BTC options), OKX `public/open-interest` (BTC-USD options), and the Deribit BTC index.
- It merges both venues by strike, drops expired contracts, and computes:
  - the 5 largest call walls and put walls, with distance from spot
  - put/call open-interest ratio
  - max pain for the next sizable expiry and for the largest expiry
- Grok gets the snapshot and writes a short positioning brief. It is told what the data cannot show (dealer positioning).
- `/check` calls the same Grok model with OpenRouter's `:online` web search and must separate primary-source facts from unconfirmed reports.
- Optional daily brief: uncomment the `[triggers] crons` block in `wrangler.toml` and the Worker's `scheduled()` handler posts `/btc` to every allowed chat.

## Files

- `worker.js` — Worker entrypoint: Telegram webhook with `X-Telegram-Bot-Api-Secret-Token` check, `ALLOWED_CHAT_ID` allowlist, council, `/btc`, `/check`, and `scheduled()`. Long jobs run in `ctx.waitUntil`.
- `market.js` — options data fetch + pure aggregation helpers (`parseDeribit`, `parseOkx`, `maxPain`, `summarize`, `formatSnapshot`).
- `wrangler.toml` — minimal config; secrets live in the Cloudflare dashboard, never in code.
- `test.mjs` — unit tests for routing, allowlist, message splitting, council flow, options math, and `/btc` `/check` flows with fixtures. Runs in CI on every push.

## Setup (Cloudflare Workers)

1. Create a Telegram bot via `@BotFather` (`/newbot`) and copy the bot token.
2. Create an OpenRouter API key at `openrouter.ai` and add credits.
3. Deploy `worker.js` + `market.js` as a Cloudflare Worker and add these **Secrets** in **Settings → Variables and Secrets**:
   - `TELEGRAM_TOKEN` — Telegram bot token
   - `OPENROUTER_KEY` — OpenRouter API key
   - `WEBHOOK_SECRET` — random string for webhook header verification
   - `ALLOWED_CHAT_ID` — comma-separated allowed Telegram chat IDs
4. *(Optional)* TradingView alerts: add a random `TV_SECRET` secret, then set the alert's webhook URL to `<WORKER_URL>/tv?key=<TV_SECRET>` (TradingView Essential plan or higher, with 2FA on). Without `TV_SECRET` the endpoint returns 403.
5. *(Optional)* variables: `MODELS` (`Name=model_id,...`), `CHAIR` (model id), `GROK_MODEL` (model for `/btc` and `/check`).
6. Register the webhook:
   ```text
   https://api.telegram.org/bot<TELEGRAM_TOKEN>/setWebhook?url=<WORKER_URL>&secret_token=<WEBHOOK_SECRET>
   ```

## Tests

```bash
node test.mjs                                        # unit tests, no network
LIVE=1 OPENROUTER_KEY=... node test.mjs "question"   # full live council
LIVE=btc OPENROUTER_KEY=... node test.mjs            # live /btc
LIVE=check OPENROUTER_KEY=... node test.mjs "claim"  # live /check
```

Behind an HTTPS proxy, add `NODE_USE_ENV_PROXY=1` (Node ≥ 22.21).

## Roadmap

Full, ordered list: [docs/ROADMAP.md](docs/ROADMAP.md)


**Done**
- Multi-model council with Grok as chair
- `/btc`: live Deribit + OKX options map with a Grok brief
- `/check`: Grok rumor fact-check with sources
- Daily brief via Cloudflare cron, CI tests

**Next**
- Use xAI's native API with X search directly, so `/check` can read the X posts where rumors start, not only the web
- Track open-interest changes day over day (which walls are being added or closed)
- Add CME and ETH options

## Disclaimer

Market output is informational only and not financial advice.

## License

MIT
