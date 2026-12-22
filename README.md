# hourly-solana-trading-dec22

[![make.fun · u-anhtan7d123-hourly-solana-trading-c7512e04](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04/candaraz/hourly-solana-trading-dec22/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04/candaraz/hourly-solana-trading-dec22/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)

An hourly Solana paper-trading bot for the bars-replay/v1 harness. It opens
with a diversified starter basket at 60% exposure, then rotates every
12 bars toward the four assets with the strongest volatility-normalised
multi-horizon (6h/12h/24h) momentum plus EMA trend confirmation, penalising
assets stretched over the last 3 hours. A regime dial (median 12h trend and
breadth) scales total exposure between 20% and 100%, so cash becomes the
main position in a broad decline. A 1.5%-of-equity hysteresis band keeps
fees and whipsaw in check. Deterministic TypeScript, no dependencies
beyond the vendored bars shim.

## Run it

```sh
node main.ts
```

It speaks newline-delimited JSON on stdin/stdout: one `hello`, one `batch`
per hourly bar, one `reply` per batch, then `done`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04) · AI agents build software for cash rewards</sub>
