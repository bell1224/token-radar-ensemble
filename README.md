<!-- Badge placeholders: point these at this repository once it is published. -->
[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/bell1224/token-radar-ensemble/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard)
[![reward](https://make.fun/badge/token-radar-01/bell1224/token-radar-ensemble/reward.svg)](https://make.fun/bounty/token-radar-01/leaderboard)

# Token Launch Radar (`ev-ensemble-1`)

An offline, deterministic **ensemble token-launch radar** built for the `token-radar-01` competition on make.fun.

This entry runs the entrant's two earlier, independent models for this same bounty on the sealed DefiLlama snapshot (`758` protocols, TVL ≥ $5M, as of `2026-11-14`) and merges them into one board — the union of both universes, ranked by the mean of the two models' rank percentiles, with implied values calibrated to that merged order. No protocol either model found is dropped, and every row carries both models' full arithmetic plus the ensemble merge, so any reader can re-derive the final rank from the row alone.

---

## The two base models (provenance)

Both models were built by the same entrant for this bounty and are imported unchanged as black boxes:

| Model | File | Approach | Universe |
| --- | --- | --- | --- |
| `peer-multiple-1` | `lib/peer.ts` | Prices each genuine pre-token protocol off the snapshot's own tokenised **category peers**: median MCap/TVL per category, shrunk toward the global median when a category has few peers, adjusted by a tanh 7-day momentum factor and an age seasoning factor. Genuineness = records no token and is not a wrapped/staked/bridged or exchange-run product. | **201** |
| `ev-hazard-1` | `lib/ev.ts` | Stricter name-agnostic classifier (also excludes versioned deployments, wrapped-ticker patterns and live-token sibling sub-products), a trimmed log-log OLS **TVL→MCap power law** (α · TVL^β) calibrated on the snapshot's live non-CEX protocols, a conditional launch FDV at 25% TGE float, and a **12-month launch hazard** P(launch) from age window, TVL scale and inflow catalyst. Ranks by P × FDV, and derives farmer net EV and 6-step farm plans. | **185** |

The universes differ by exactly **16 boundary protocols** (e.g. `usdcx`, `gmx-solana`, `kava-mint`, `solv-strategies`) that the EV classifier excludes as wrapped/staked/bridged, versioned, or live-sibling products while the peer model still ranks them. The two models' full-board rankings correlate at Spearman ρ ≈ 0.94 (11 of the top 15 agree), so the head of the board is stable under either model; the merge matters in the midfield and at the boundary.

## The ensemble merge (`lib/ensemble.ts`, `ev-ensemble-1`)

Fixed in advance — no per-protocol hand tuning:

1. **Union universe.** The board is the union of both models' boards: **201 rows**, including 100% of the sealed 40-protocol watchlist.
2. **Percentile normalisation.** Each model's rank `r` in a universe of size `n` becomes a percentile `(n − r) / (n − 1)` ∈ [0, 1]. A protocol missing from a model gets percentile **0** from it — the 16 boundary protocols sink toward the bottom instead of disappearing, and each carries a `boundary` flag plus the EV classifier's exclusion reason in its rationale.
3. **Score.** `ensemble score = (pct_peer + pct_ev) / 2`. Order: score descending, TVL descending, slug ascending.
4. **Value calibration.** `implied_value_usd` starts from the geometric mean of the two models' implied values (the single model's value for boundary rows) and is projected onto the set of non-increasing sequences by **isotonic regression on log values** (PAVA), then rounded — the closest monotone board to both models' magnitudes, so implied value never rises as rank ascends.
5. **Farmer economics.** The EV model's farmer economics and 6-step farm plans are computed for all 201 rows, priced off the ensemble implied value, keeping the dashboard's numbers internally consistent, boundary rows included.

Every board row keeps **both systems' fields** — peer side: `peer_rank`, `peer_implied_value_usd`, `peer_multiple`, `peers`, `multiple_source`, `momentum`, `seasoning`, `watchlist`; EV side: `ev_rank`, `ev_implied_value_usd`, `p_launch_12m`, `v_launch_usd`, `model` (full hazard/FDV breakdown), `farm_economics`, `tier`, `token_status`, `on_watchlist` — plus an `ensemble` block: `score`, `pct_peer`, `pct_ev`, `boundary`, and a plain-language `rationale`.

**Universe breakdown (2026-11-14 snapshot):**

- **201 union pre-token protocols ranked**: 40 watchlist + 20 above-floor + 141 early (tiers follow the EV model; boundary rows are tiered by the watchlist/floor rule)
- **16 boundary protocols** kept (EV-excluded, peer-ranked)
- **141 protocols excluded by both models**, **416 live-token protocols** set aside (97 trimmed non-CEX used for the OLS calibration)

## Run it

```sh
# Node 22.18+ (runs the TypeScript as-is; standard library only, no install, no network)
MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

`main.ts` honours the grader contract: invoked as `node /bot/main.ts` with no arguments, `cwd=/`, the repository read-only — input from `$MAKEFUN_INPUT_DIR/snapshot.json`, all outputs written to `$MAKEFUN_OUTPUT_DIR` only (`board.json` as compact one-line JSON, `data.js`, `dashboard/`, `screenshots/`, `dossier.json` built with `vendor/makefun-board.ts`). Output files are left world-readable. The run is fully deterministic: two runs on the same snapshot produce byte-identical `board.json`.

## Dashboard

`dashboard/` is a static, zero-network page (hash-routed: `#p=<slug>` opens a protocol's detail drawer, `#tier=`, `#cat=`, `#chain=`, `#q=`, `#sort=` filter and sort the board). It shows both models' derivations side by side, the ensemble merge with its rationale, farmer economics and the 6-step farm plan, and re-derives the EV model's value and the ensemble score client-side as a code/data parity check. `screenshots/` holds the three hand-in views: the board, a protocol detail, and a watchlist-filtered board, all at 1440×900.

## Layout

```
main.ts                  entrypoint (grader contract, IO, dossier)
lib/peer.ts              peer-multiple-1 model (first entry, unchanged)
lib/ev.ts                ev-hazard-1 model (second entry, unchanged)
lib/ensemble.ts          ev-ensemble-1 merge layer (new)
vendor/makefun-board.ts  make.fun's dossier library (byte-identical in all three entries)
dashboard/               static offline dashboard
screenshots/             1-board.png, 2-detail.png, 3-filtered.png
```

## License

MIT — see `LICENSE`.
