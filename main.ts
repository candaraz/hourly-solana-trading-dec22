// Hourly Solana paper-trading bot for the bars-replay/v1 harness.
//
// Design, chosen from offline replay experiments on the kit's dev window
// (rolling 72-hour windows plus block-bootstrap paths at three drifts,
// all charged the harness fee, slippage and pool impact):
//   - Open with a diversified starter basket at 60% exposure, so the bot
//     participates from the first bar instead of waiting for a signal.
//   - Every 12 bars, score each asset by volatility-normalised multi-horizon
//     momentum (6h/12h/24h) plus an EMA(6/18) trend term, minus a penalty
//     for a stretched last 3 hours (short-horizon mean reversion).
//   - Hold the top four names, softmax-weighted under the 25% cap.
//   - A regime dial (median 12h trend + breadth) scales total exposure
//     between 20% and 100% around a 70% centre: cash is the main position
//     in a broad decline, full exposure in a broad advance.
//   - A 1.5%-of-equity hysteresis band keeps turnover, and therefore fees,
//     in check; rebalancing only every 12 bars beat every 3/6 bars in
//     every test regime, because whipsaw costs more than freshness earns.
// Deterministic: no clock, no environment, no randomness.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const STARTER_EXPOSURE = 0.6;
const FIRST_ROTATION_BAR = 6;
const REBALANCE_EVERY = 12;
const TOP_N = 4;
const WEIGHT_CAP = 0.25;
const SOFTMAX_TEMP = 0.7;
const TRADE_BAND = 0.015;
const MAX_SLIPPAGE_BPS = 300;

const closes = new Map<string, number[]>();
let lastRotation = -1000;
let started = false;

function logReturn(history: number[], bars: number): number {
  if (history.length <= bars) return 0;
  return Math.log(history[history.length - 1] / history[history.length - 1 - bars]);
}

function hourlyVolatility(history: number[]): number {
  const from = Math.max(1, history.length - 24);
  const moves: number[] = [];
  for (let i = from; i < history.length; i++) {
    moves.push(Math.log(history[i] / history[i - 1]));
  }
  if (moves.length < 3) return 0.01;
  const mean = moves.reduce((a, b) => a + b, 0) / moves.length;
  const variance = moves.reduce((a, b) => a + (b - mean) * (b - mean), 0) / moves.length;
  return Math.max(Math.sqrt(variance), 0.002);
}

function ema(history: number[], span: number): number {
  const alpha = 2 / (span + 1);
  let value = history[0];
  for (let i = 1; i < history.length; i++) {
    value = alpha * history[i] + (1 - alpha) * value;
  }
  return value;
}

function assetScore(history: number[]): number {
  const vol = hourlyVolatility(history);
  const momentum =
    history.length > 24
      ? (0.5 * logReturn(history, 6) + 0.7 * logReturn(history, 12) + 1.0 * logReturn(history, 24)) /
        (Math.sqrt(12) * vol)
      : logReturn(history, 6) / (Math.sqrt(6) * vol);
  const trend = Math.log(ema(history, 6) / ema(history, 18)) / (Math.sqrt(12) * vol);
  const stretched = logReturn(history, 3) / (Math.sqrt(3) * vol);
  return momentum + 0.5 * trend - 0.8 * stretched;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function regimeExposure(symbols: string[]): number {
  const trends = symbols.map((s) => logReturn(closes.get(s) ?? [], 12));
  const breadth = trends.filter((t) => t > 0).length / Math.max(symbols.length, 1);
  const dial = 0.7 + 0.35 * Math.tanh(median(trends) / 0.03) + 0.2 * (breadth - 0.5);
  return Math.min(1, Math.max(0.2, dial));
}

function targetWeights(symbols: string[]): Map<string, number> {
  const scored = symbols
    .map((symbol) => ({ symbol, score: assetScore(closes.get(symbol) ?? []) }))
    .sort((a, b) => b.score - a.score || (a.symbol < b.symbol ? -1 : 1));
  const top = scored.slice(0, TOP_N);
  const exposure = regimeExposure(symbols);
  const raw = top.map((t) => Math.exp(SOFTMAX_TEMP * (t.score - top[0].score)));
  const rawTotal = raw.reduce((a, b) => a + b, 0);
  const weights = new Map<string, number>();
  top.forEach((t, i) => weights.set(t.symbol, (exposure * raw[i]) / rawTotal));
  for (let pass = 0; pass < 3; pass++) {
    let overflow = 0;
    for (const [symbol, weight] of weights) {
      if (weight > WEIGHT_CAP) {
        overflow += weight - WEIGHT_CAP;
        weights.set(symbol, WEIGHT_CAP);
      }
    }
    if (overflow <= 0) break;
    const room = [...weights.keys()].filter((s) => (weights.get(s) ?? 0) < WEIGHT_CAP);
    if (room.length === 0) break;
    for (const symbol of room) weights.set(symbol, (weights.get(symbol) ?? 0) + overflow / room.length);
  }
  return weights;
}

function ordersToward(state: BarsState, weights: Map<string, number>): OrderInput[] {
  const equity = Number(state.equity);
  const minNotional = Number(state.hello.fees.min_notional_quote_units);
  const band = Math.max(minNotional, TRADE_BAND * equity);
  const orders: OrderInput[] = [];
  let cashLeft = Number(state.cash);

  for (const symbol of state.symbols.keys()) {
    const held = state.positions.get(symbol);
    if (!held || held.qty === 0n) continue;
    const current = Number(state.value(symbol, held.qty));
    const wanted = (weights.get(symbol) ?? 0) * equity;
    if (current - wanted > band && current > 0) {
      const fraction = Math.min(1, (current - wanted) / current);
      const qty = (held.qty * BigInt(Math.round(fraction * 1_000_000))) / 1_000_000n;
      if (qty > 0n) {
        orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }
  }

  for (const [symbol, weight] of weights) {
    const held = state.positions.get(symbol);
    const current = held ? Number(state.value(symbol, held.qty)) : 0;
    const wanted = weight * equity;
    if (wanted - current <= band) continue;
    const room = Number(state.weightRoom(symbol));
    const spend = Math.min(wanted - current, room, cashLeft);
    if (spend < minNotional) continue;
    const notional = BigInt(Math.floor(spend));
    orders.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
    cashLeft -= spend;
  }

  return orders.slice(0, state.hello.caps.max_orders_per_bar);
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const history = closes.get(bar.symbol) ?? [];
      history.push(Number(bar.c));
      closes.set(bar.symbol, history);
    }
    if (state.warmingUp) return [];

    const symbols = [...state.symbols.keys()].filter((s) => (closes.get(s)?.length ?? 0) > 0);
    if (symbols.length === 0) return [];

    if (!started) {
      started = true;
      lastRotation = state.seq - state.warmupBars;
      const each = STARTER_EXPOSURE / symbols.length;
      return ordersToward(state, new Map(symbols.map((s) => [s, each])));
    }

    const barIndex = state.seq - state.warmupBars;
    if (barIndex < FIRST_ROTATION_BAR || barIndex - lastRotation < REBALANCE_EVERY) return [];
    lastRotation = barIndex;
    return ordersToward(state, targetWeights(symbols));
  },
});
