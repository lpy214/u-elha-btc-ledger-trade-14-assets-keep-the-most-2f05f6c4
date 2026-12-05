# STRATEGY.md — BTC Ledger bot

## The game

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY against
BTC on 15-minute candles. Every trade pays a 0.3% fee and fills at the open of
the asset's next candle. The score is **final BTC × (1 − worst drawdown)**,
so a loss avoided is worth exactly as much as a gain made, and an entry needs
at least one filled trade to be prize-eligible. The bot is therefore built to
be selective: it would rather sit in BTC (flat) than buy a move it cannot
confirm, and it exits losing positions fast.

## How it decides

One decision per candle line, per asset, independently — but all three assets
share one BTC balance, so buys are sized off total holdings.

**Entry (buy 33% of total holdings).** All three must hold:

1. **Fast EMA above slow EMA by more than 0.6%.** Fast EMA is 10 candles
   (2.5 hours), slow EMA is 40 candles (10 hours), both on closes. A 0.6%
   gap means the short-term trend is clearly above the longer-term trend, not
   noise — the 15-minute alt/BTC ratios wiggle by fractions of a percent
   constantly, and a 0.3% fee each way punishes every false entry.
2. **The slow EMA itself is rising.** The slow EMA now must be above the
   slow EMA 12 candles ago. This is the downtrend filter: in a falling
   market, short bounces push the fast EMA over the slow one, but the slow
   EMA keeps falling, so no buy fires.
3. **No cooldown.** After a sell, the asset waits 4 candles before it may
   re-enter, so a whipsaw cannot buy straight back into the same move.
4. **The BTC is actually free.** The bot keeps its own ledger in exact
   integers (see below) and only buys when the spend fits in the BTC balance
   minus buys already waiting to fill.

Warm-up: no entry before 41 candles of history exist (the slow EMA needs 40).

**Exit (sell 100% of the position).** The first of these that fires:

- **Stop-loss:** close falls 2% below the entry close.
- **Trailing stop:** close falls 5% below the highest close seen while holding.
- **Trend reversal:** the fast/slow gap falls below −0.1%, and the position
  has been held at least 4 candles (so a one-candle dip right after entry
  cannot shake it out).

**Position sizing.** Each entry is 33% of total holdings, so the most the bot
can hold across the three assets is 99%, and a single bad leg can cost at
most about a third of holdings plus fees. There is no pyramiding: one leg per
asset, entered once, exited whole.

## The internal ledger

An order decided on a line fills at the open of the asset's *next* candle,
so the bot cannot know from its own answers alone what it holds. It therefore
replays the house engine's arithmetic in exact integers (BigInt):

- BTC balance, quantity held per asset, and each asset's latest close.
- A pending buy's spend is reserved against the balance; a pending sell's
  quantity is reserved against the position.
- When an asset's next line arrives exactly one step (15 minutes) after the
  order's line, the fill is applied at that candle's open with the 0.3% fee;
  a later line means the asset had no candle at the next step and the order
  was rejected, so nothing changes.

This keeps the bot's view of its holdings exact, so it never sells a position
it does not hold and never decides a buy the replay would reject for lack of
BTC. (It also means the bot never trades on stale state after a gap.)

## What it does not do

- No shorting: the only way to be "out" of an asset is to hold BTC.
- No randomness, no clock, no network, no state between runs: the same
  candles always give the same answers, so the two grading runs agree.
- No fitted per-asset parameters: the same EMA lengths, gaps, stops and sizes
  apply to ETH, SOL and RAY alike. Nothing is tuned to a single asset's
  history.

## Practice-window result

Backtested on the practice window (2026-12-01T00:15Z–2026-12-04T00:00Z,
288 steps, the kit's `dataset/`), with an exact integer replica of the house
engine:

- **Score 1.0326 BTC** (final 1.0530 BTC, worst drawdown 1.94%, 7 trades). The gap was first 0.8% (score 1.0284); 0.6% enters the same uptrends a little earlier, 0.5% over-trades (score 1.0241, 9 trades).
- The hold baseline scores exactly 1.0000 with 0 trades (and is not
  prize-eligible); the kit's momentum baseline scores 0.6209 on the same
  window (440 trades — the 0.3% fee and the one-step fill lag eat it alive).
- A plain buy-and-hold of 33% in each asset scores 1.0544 on this window,
  but it has no defence at all if the final window trends down; this bot
  gives up about 0.026 of score in a steady uptrend to keep its downside
  bounded.
- Stress checks on the same window: **time-reversed** (a steady ~9%
  downtrend) scores 0.9932 with only 2 trades — it mostly stays in BTC;
  **shuffled returns** (same volatility, no trend) scores 1.0136 and 0.9883
  on two seeds. Average across practice / reversed / shuffled: ≈ 1.006,
  worst case ≈ 0.988.

## Parameters

| Parameter | Value | Meaning |
|---|---|---|
| Fast EMA | 10 candles | 2.5 h trend |
| Slow EMA | 40 candles | 10 h trend |
| Buy gap | 0.6% | fast must exceed slow by this much |
| Slope window | 12 candles | slow EMA must be rising over this |
| Buy size | 33% | of total holdings per entry |
| Stop-loss | 2% | under entry close |
| Trailing stop | 5% | under peak close while holding |
| Trend exit | gap < −0.1% | after ≥ 4 candles held |
| Cooldown | 4 candles | after a sell, before re-entry |

## Run it

```sh
node main.ts
```

Reads candle lines on stdin, writes one JSON decision per line on stdout.
