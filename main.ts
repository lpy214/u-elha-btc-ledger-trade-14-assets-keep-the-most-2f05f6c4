// BTC Ledger bot: slow EMA trend following on ETH/SOL/RAY quoted in BTC.
//
// One decision per 15-minute candle line, answered before the next line is
// sent. The bot is long-only in the three altcoins against BTC (BTC itself is
// the cash it holds when flat), because the score is final BTC times
// (1 - worst drawdown): a loss avoided is worth as much as a gain made, so
// the bot only buys a confirmed uptrend, sizes each leg at a third of total
// holdings, and exits on a stop, a trailing stop, or a trend reversal.
//
// The rules it keeps (see STRATEGY.md for the reasoning):
//   - An order fills at the open of the asset's next candle, so the bot tracks
//     its own ledger in exact integers (BigInt, the same arithmetic as the
//     house engine) to know what it really holds and what a buy may spend.
//   - A buy is 33% of total holdings; a sell is 100% of the position.
//   - No trade is ever decided on a guess: a buy needs the fast EMA above the
//     slow EMA by more than 0.6% and the slow EMA itself rising over the last
//     12 candles, so dead-cat bounces in a downtrend do not trigger entries.
//     (The gap was 0.8% in the first draft; grading the practice window
//     showed 0.6% enters the same uptrends a little earlier for a better
//     practice score, 1.0326 BTC against 1.0284, while 0.5% over-trades.)
//   - Deterministic: no randomness, no clock, no network, no state carried
//     between runs. The same candles always give the same answers.
//
// Protocol (agent-fun/btc-ledger/v1): stdin lines are
//   {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
// with prices as decimal integer strings in pBTC per whole unit; each line is
// answered with exactly one of {"action":"hold"}, {"action":"buy","pct":N},
// {"action":"sell","pct":N}. Runs as `node main.ts` (Node 22+).

const STEP_MS = 15 * 60_000;
const PBTC_PER_BTC = 10n ** 12n;
const START_PBTC = PBTC_PER_BTC;
const FEE_BPS = 30n;
const BPS = 10_000n;

// Strategy parameters (tuned on the practice window, Dec 1-4 2026, and
// stress-checked on the same window mirrored and shuffled; see STRATEGY.md).
const FAST_N = 10; // fast EMA length, in candles (2.5 hours)
const SLOW_N = 40; // slow EMA length, in candles (10 hours)
const SLOPE_N = 12; // slow EMA must be rising over this many candles
const BUY_GAP = 0.006; // fast EMA must exceed slow EMA by more than 0.6%
const BUY_PCT = 33; // each entry spends 33% of total holdings
const STOP_PCT = 0.02; // exit if close falls 2% under the entry close
const TRAIL_PCT = 0.05; // exit if close falls 5% under the peak close held
const EXIT_GAP = -0.001; // exit if fast/slow gap falls under -0.1%
const MIN_HOLD = 4; // trend exits need at least this many candles held
const COOLDOWN = 4; // candles to wait after a sell before re-entering

const HOLD_LINE = '{"action":"hold"}\n';

/** Exact integer helpers, the same arithmetic as the house engine. */
const valueOf = (qty: bigint, price: bigint): bigint => (qty * price) / PBTC_PER_BTC;
const afterFee = (x: bigint): bigint => (x * (BPS - FEE_BPS)) / BPS;

/** One asset's trend state: its close history and its position, if any. */
interface AssetState {
  closes: number[]; // closes in pBTC per unit, as doubles (ratios only)
  slowEmaHist: number[]; // slow EMA after each candle, for the slope check
  pending: { side: 'buy' | 'sell'; amount: bigint; t: number } | null;
  position: { entry: number; peak: number; since: number } | null;
  cooldown: number;
}

const states = new Map<string, AssetState>();
function stateFor(asset: string): AssetState {
  let s = states.get(asset);
  if (s === undefined) {
    s = { closes: [], slowEmaHist: [], pending: null, position: null, cooldown: 0 };
    states.set(asset, s);
  }
  return s;
}

/** The bot's own ledger, in exact integers, mirroring the house engine. */
let btc = START_PBTC;
const qty = new Map<string, bigint>();
const latest = new Map<string, bigint>();

/** Total holdings: BTC balance plus every position at its latest close. */
function totalHoldings(): bigint {
  let e = btc;
  for (const [a, q] of qty) {
    if (q > 0n) e += valueOf(q, latest.get(a)!);
  }
  return e;
}

/** Spend already committed by buys still waiting to fill. */
function waitingBuys(): bigint {
  let s = 0n;
  for (const st of states.values()) {
    if (st.pending !== null && st.pending.side === 'buy') s += st.pending.amount;
  }
  return s;
}

/**
 * An EMA over the last n closes, seeded with the oldest close in the window
 * and walked forward: e = x * k + e * (1 - k), k = 2 / (n + 1).
 */
function ema(closes: number[], n: number): number {
  const k = 2 / (n + 1);
  let e = closes[closes.length - n];
  for (let i = closes.length - n + 1; i < closes.length; i++) {
    e = closes[i] * k + e * (1 - k);
  }
  return e;
}

/** Settle the order decided on this asset's previous line, if it filled. */
function settle(state: AssetState, open: bigint, closeNum: number, t: number): void {
  const p = state.pending;
  state.pending = null;
  if (p === null) return;
  // The order filled at this candle's open only when this is the very next
  // step; a later line means the asset had no candle at the next step and the
  // order was rejected, so nothing changed.
  if (t !== p.t + STEP_MS) return;
  if (p.side === 'buy') {
    const q = (afterFee(p.amount) * PBTC_PER_BTC) / open;
    if (q === 0n) return; // rejected at the fill: takes no BTC.
    btc -= p.amount;
    const asset = currentAsset;
    qty.set(asset, (qty.get(asset) ?? 0n) + q);
    state.position = { entry: closeNum, peak: closeNum, since: 0 };
    return;
  }
  // Sell: proceeds at this candle's open, less the 0.3% fee.
  const gross = valueOf(p.amount, open);
  btc += afterFee(gross);
  const asset = currentAsset;
  qty.set(asset, (qty.get(asset) ?? 0n) - p.amount);
  if ((qty.get(asset) ?? 0n) > 0n) {
    // A rounding dust remainder: keep tracking it as a fresh position.
    state.position = { entry: closeNum, peak: closeNum, since: 0 };
  }
}

let currentAsset = '';

/** The decision for one candle line. */
function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD_LINE;
  }
  if (c === null || typeof c !== 'object') return HOLD_LINE;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD_LINE;
  }
  const tNum = t as number;
  const openBig = BigInt(open);
  const closeBig = BigInt(close);
  const closeNum = Number(close); // pBTC per unit; ratios only, scale-free
  currentAsset = asset;
  const st = stateFor(asset);

  settle(st, openBig, closeNum, tNum);
  latest.set(asset, closeBig);
  st.closes.push(closeNum);
  const heldQty = qty.get(asset) ?? 0n;
  if (st.position !== null) {
    st.position.since += 1;
    if (closeNum > st.position.peak) st.position.peak = closeNum;
  }

  if (st.closes.length < SLOW_N + 1) return HOLD_LINE;
  const fast = ema(st.closes, FAST_N);
  const slow = ema(st.closes, SLOW_N);
  st.slowEmaHist.push(slow);
  const gap = fast / slow - 1;

  if (heldQty > 0n && st.position !== null) {
    const p = st.position;
    const stopHit = closeNum < p.entry * (1 - STOP_PCT);
    const trailHit = closeNum < p.peak * (1 - TRAIL_PCT);
    const trendOff = gap < EXIT_GAP && p.since >= MIN_HOLD;
    if (stopHit || trailHit || trendOff) {
      // Sell the whole position: want is 100% of holdings, capped at what
      // the position holds (the engine does the same capping).
      const want = totalHoldings();
      const q = (want * PBTC_PER_BTC) / closeBig;
      const amount = q >= heldQty ? heldQty : q;
      if (amount === 0n) return HOLD_LINE;
      st.pending = { side: 'sell', amount, t: tNum };
      st.position = null;
      st.cooldown = COOLDOWN;
      return '{"action":"sell","pct":100}\n';
    }
    return HOLD_LINE;
  }

  // Flat: only buy a confirmed uptrend, and only with BTC actually free.
  if (st.cooldown > 0) {
    st.cooldown -= 1;
    return HOLD_LINE;
  }
  const slopeOk =
    st.slowEmaHist.length > SLOPE_N &&
    slow / st.slowEmaHist[st.slowEmaHist.length - SLOPE_N - 1] - 1 > 0;
  if (gap > BUY_GAP && slopeOk) {
    const spend = (totalHoldings() * BigInt(BUY_PCT)) / 100n;
    if (spend > 0n && spend <= btc - waitingBuys()) {
      st.pending = { side: 'buy', amount: spend, t: tNum };
      return `{"action":"buy","pct":${BUY_PCT}}\n`;
    }
  }
  return HOLD_LINE;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8; a last line
 * with no newline is yielded too. Each line is answered before the next is
 * read on, in lockstep with the replay.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(decide(line))) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
