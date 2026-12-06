# Roadmap

Small, shippable steps. Each one lands with tests and green CI. Take the first unchecked item.

- [x] Multi-model council with Grok as chair
- [x] `/btc`: live Deribit + OKX BTC options map with a Grok brief
- [x] `/check`: Grok rumor fact-check with sources
- [x] Daily brief via Cloudflare cron, CI on every push
- [ ] **Exchange failover:** if Deribit or OKX fails, build the `/btc` snapshot from the venue that answered and say which one is missing (test with a failing fake fetch)
- [ ] **Day-over-day open interest:** store yesterday's snapshot in Cloudflare KV (optional `OI_KV` binding) and show the walls that grew or shrank the most in `/btc`; skip quietly when no KV is bound
- [ ] **`/eth`:** same options map for ETH (Deribit `currency=ETH`, OKX `instFamily=ETH-USD`), reusing `market.js`
- [ ] **`/expiry`:** table of the next 4 sizable expiries with open interest, max pain and put/call ratio
- [ ] **xAI native path:** when `XAI_API_KEY` is set, call `api.x.ai` directly (with X search for `/check`); otherwise keep OpenRouter. Document whether it was live-tested
- [ ] **Usage stats:** log tokens and latency per model call and show the last run in `/models`
