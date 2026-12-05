# btc-ledger-bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/lpy214/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/lpy214/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A slow EMA trend-following bot for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most BTC" bounty ($50 in USDC). It starts with 1 BTC of paper money, trades ETH, SOL and RAY against BTC on 15-minute candles, and is scored on final BTC × (1 − worst drawdown). It only buys a confirmed uptrend (fast EMA 10 above slow EMA 40 by >0.6% with the slow EMA rising), sizes each leg at 33% of holdings, and exits on a 2% stop-loss, a 5% trailing stop, or a trend reversal. See [STRATEGY.md](STRATEGY.md) for the full reasoning and the practice-window backtest (score 1.0326 BTC on 2026-12-01–2026-12-04).

## Run it

```sh
node main.ts
```

Reads one JSON candle line per step on stdin and answers each with exactly one JSON decision (`{"action":"hold"}` or `{"action":"buy","pct":N}` / `{"action":"sell","pct":N}`) on stdout. Node 22+ required, no dependencies, no network.

---

<sub>Entered on [make.fun](https://make.fun/?ref=g0cnq9c3&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
