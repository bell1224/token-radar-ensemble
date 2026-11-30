// Token Launch Radar — Ensemble Layer (ev-ensemble-1)
//
// This entry does not pick between the entrant's two earlier token-radar-01 models. It runs both,
// unchanged, on the same sealed snapshot and merges their verdicts:
//
//   peer model  lib/peer.ts  "peer-multiple-1": prices every genuine pre-token protocol off the
//               snapshot's own tokenised category peers (median MCap/TVL, shrunk to the global
//               median), with momentum and seasoning factors. Universe: 201 protocols.
//   EV model    lib/ev.ts    "ev-hazard-1": classifies with stricter derivative/sibling rules,
//               calibrates a trimmed log-log OLS TVL->MCap power law, and ranks by
//               P(launch within 12m) x conditional launch FDV. Universe: 185 protocols.
//
// The two universes differ only in 16 boundary protocols the EV classifier excludes as wrapped /
// staked / bridged / versioned / live-sibling products while the peer model still ranks them.
// The ensemble board is the UNION (201 rows): no protocol either model found is dropped.
//
// Merge rule (fixed in advance, no per-protocol hand tuning):
//   1. Each model's rank r in a universe of size n becomes a percentile (n - r) / (n - 1) in [0, 1].
//   2. A protocol missing from a model gets percentile 0 from that model (the boundary 16 get 0
//      from the EV model, so they sink to the bottom of the board instead of disappearing).
//   3. Ensemble score = the mean of the two percentiles. Order: score desc, TVL desc, slug asc.
//   4. implied_value_usd is calibrated to the ensemble order: the geometric mean of the two
//      models' implied values (the single model's value for boundary rows), projected onto the
//      set of non-increasing sequences by isotonic regression on log values (PAVA), then rounded.
//      The board therefore stays gate-valid (implied value never rises as rank ascends) while
//      tracking both models' magnitudes.
//
// Farmer economics and the 6-step farm plans are the EV model's, priced off the ensemble implied
// value so the dashboard's numbers are internally consistent for all 201 rows, boundary included.
// Every row keeps both models' full field sets plus an `ensemble` block with the two percentiles,
// the score, the boundary flag and a plain-language rationale, so any reader can re-derive the
// merged rank from the row alone.

import * as ev from './ev.ts';
import * as peer from './peer.ts';

export const ENSEMBLE_VERSION = 'ev-ensemble-1';

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;
const round6 = (n: number): number => Math.round(n * 1_000_000) / 1_000_000;
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Rank r (1-based) in a universe of n becomes a percentile in [0, 1]: best = 1, worst = 0. */
export function rankPercentile(rank: number, n: number): number {
  if (n <= 1) return 1;
  return (n - rank) / (n - 1);
}

/**
 * Isotonic regression (pool-adjacent-violators) onto non-increasing sequences, least squares,
 * equal weights. Applied to log implied values so the calibrated board values are the closest
 * non-increasing sequence to the two models' geometric mean, in relative terms.
 */
export function isotonicDescending(values: number[]): number[] {
  const blocks: { sum: number; count: number }[] = [];
  for (const v of values) {
    blocks.push({ sum: v, count: 1 });
    while (blocks.length >= 2) {
      const b = blocks[blocks.length - 1]!;
      const a = blocks[blocks.length - 2]!;
      if (a.sum / a.count >= b.sum / b.count) break;
      blocks.splice(blocks.length - 2, 2, { sum: a.sum + b.sum, count: a.count + b.count });
    }
  }
  const out: number[] = [];
  for (const b of blocks) {
    for (let i = 0; i < b.count; i++) out.push(b.sum / b.count);
  }
  return out;
}

export interface EnsembleBlock {
  score: number;
  pct_peer: number;
  pct_ev: number;
  boundary: boolean;
  rationale: string;
}

/** One row of the ensemble board: both models' full field sets plus the ensemble block. */
export interface EnsembleRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  tier: ev.PreTokenTier;
  on_watchlist: boolean;
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  // peer-multiple-1 system (null only if the peer model ever missed the protocol)
  peer_rank: number | null;
  peer_implied_value_usd: number | null;
  peer_multiple: number | null;
  peers: number | null;
  multiple_source: 'category' | 'global' | null;
  momentum: number | null;
  seasoning: number | null;
  // ev-hazard-1 system (null on the 16 boundary rows the EV classifier excluded)
  ev_rank: number | null;
  ev_implied_value_usd: number | null;
  p_launch_12m: number | null;
  v_launch_usd: number | null;
  model: ev.ModelBreakdown | null;
  farm_economics: ev.FarmEconomics;
  farm_steps: string[];
  ensemble: EnsembleBlock;
}

export interface EnsembleCounts extends ev.UniverseCounts {
  ev_excluded_count: number;
  peer_universe: number;
  ev_universe: number;
  boundary_count: number;
}

export interface EnsembleRadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model_versions: { peer: string; ev: string; ensemble: string };
  model_config: ev.ModelConfig;
  calibration: ev.SnapshotCalibration;
  peer_stats: { global_median: number; global_peers: number };
  counts: EnsembleCounts;
  rows: Omit<EnsembleRow, 'farm_steps'>[];
  live: ev.LiveRow[];
  excluded_sample: ev.ExcludedRow[];
}

/** Run both models on the snapshot and merge them into the union ensemble board. */
export function buildEnsemble(snapshot: ev.Snapshot): {
  board: EnsembleRow[];
  radar: EnsembleRadarData;
  calibration: ev.SnapshotCalibration;
  counts: EnsembleCounts;
} {
  const peerResult = peer.buildRadar(snapshot as peer.Snapshot);
  const evResult = ev.buildRadar(snapshot);

  const peerBySlug = new Map(peerResult.board.map((r) => [r.slug, r]));
  const evBySlug = new Map(evResult.board.map((r) => [r.slug, r]));
  const protoBySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const nPeer = peerResult.board.length;
  const nEv = evResult.board.length;

  const watchlistSet = new Set(snapshot.watchlist);
  const liveIndex = ev.buildLiveNamespaceIndex(snapshot.protocols);

  const unionSlugs = new Set<string>([...peerBySlug.keys(), ...evBySlug.keys()]);

  interface Draft {
    slug: string;
    tvl: number;
    score: number;
    pctPeer: number;
    pctEv: number;
    boundary: boolean;
    rawValue: number;
    peerRow: peer.BoardRow | null;
    evRow: ev.BoardRow | null;
    rationale: string;
  }

  const drafts: Draft[] = [];
  for (const slug of unionSlugs) {
    const peerRow = peerBySlug.get(slug) ?? null;
    const evRow = evBySlug.get(slug) ?? null;
    const pctPeer = peerRow !== null ? round6(rankPercentile(peerRow.rank, nPeer)) : 0;
    const pctEv = evRow !== null ? round6(rankPercentile(evRow.rank, nEv)) : 0;
    const score = round6((pctPeer + pctEv) / 2);
    const boundary = evRow === null;
    const rawValue =
      peerRow !== null && evRow !== null
        ? Math.sqrt(peerRow.implied_value_usd * evRow.implied_value_usd)
        : (peerRow?.implied_value_usd ?? evRow?.implied_value_usd ?? 1);
    const tvl = protoBySlug.get(slug)?.tvl_usd ?? peerRow?.tvl_usd ?? evRow?.tvl_usd ?? 0;

    let rationale: string;
    if (peerRow !== null && evRow !== null) {
      rationale =
        `Peer-multiple model ranks #${peerRow.rank} of ${nPeer} (percentile ${pctPeer}); ` +
        `launch-EV model ranks #${evRow.rank} of ${nEv} (percentile ${pctEv}); ` +
        `ensemble score is their mean, ${score}.`;
    } else if (peerRow !== null) {
      const p = protoBySlug.get(slug);
      const reason =
        p !== undefined
          ? ev.classifyProtocol(p, watchlistSet, snapshot.floor_usd, liveIndex).reason
          : 'not classified by the launch-EV model';
      rationale =
        `Boundary case: the launch-EV classifier excluded this protocol (${reason}), so its EV ` +
        `percentile is 0; the peer-multiple model ranks it #${peerRow.rank} of ${nPeer} ` +
        `(percentile ${pctPeer}). Kept on the union board at reduced score instead of dropped.`;
    } else {
      rationale =
        `Ranked by the launch-EV model only (#${evRow!.rank} of ${nEv}, percentile ${pctEv}); ` +
        `the peer-multiple model did not include it, so its peer percentile is 0.`;
    }

    drafts.push({ slug, tvl, score, pctPeer, pctEv, boundary, rawValue, peerRow, evRow, rationale });
  }

  drafts.sort((a, b) => b.score - a.score || b.tvl - a.tvl || cmpStr(a.slug, b.slug));

  // Calibrate implied values to the ensemble order: isotonic projection of log geometric means.
  const logs = drafts.map((d) => Math.log(Math.max(1, d.rawValue)));
  const fitted = isotonicDescending(logs);
  const impliedValues = drafts.map((_, i) => Math.max(1, Math.round(Math.exp(fitted[i]!))));
  for (let i = 1; i < impliedValues.length; i++) {
    if (impliedValues[i]! > impliedValues[i - 1]!) impliedValues[i] = impliedValues[i - 1]!;
  }

  const board: EnsembleRow[] = drafts.map((d, i) => {
    const p = protoBySlug.get(d.slug)!;
    const implied = impliedValues[i]!;
    const age = d.evRow?.age_days ?? d.peerRow?.age_days ?? ev.ageDays(snapshot.as_of, p.listed_at);
    const tier: ev.PreTokenTier =
      d.evRow?.tier ??
      (watchlistSet.has(d.slug) ? 'watchlist' : p.tvl_usd >= snapshot.floor_usd ? 'above-floor' : 'early');
    const econ = ev.computeFarmEconomics(p, age, implied, ev.MODEL_CONFIG);
    const steps = ev.buildFarmSteps(p, econ).map(ev.formatFarmStep);
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: 'pre-token',
      tier,
      on_watchlist: watchlistSet.has(d.slug),
      watchlist: d.peerRow?.watchlist ?? watchlistSet.has(d.slug),
      age_days: age,
      implied_value_usd: implied,
      peer_rank: d.peerRow?.rank ?? null,
      peer_implied_value_usd: d.peerRow?.implied_value_usd ?? null,
      peer_multiple: d.peerRow !== null ? round4(d.peerRow.peer_multiple) : null,
      peers: d.peerRow?.peers ?? null,
      multiple_source: d.peerRow?.multiple_source ?? null,
      momentum: d.peerRow !== null ? round4(d.peerRow.momentum) : null,
      seasoning: d.peerRow !== null ? round4(d.peerRow.seasoning) : null,
      ev_rank: d.evRow?.rank ?? null,
      ev_implied_value_usd: d.evRow?.implied_value_usd ?? null,
      p_launch_12m: d.evRow?.p_launch_12m ?? null,
      v_launch_usd: d.evRow?.v_launch_usd ?? null,
      model: d.evRow?.model ?? null,
      farm_economics: econ,
      farm_steps: steps,
      ensemble: {
        score: d.score,
        pct_peer: d.pctPeer,
        pct_ev: d.pctEv,
        boundary: d.boundary,
        rationale: d.rationale,
      },
    };
  });

  const boundaryCount = board.filter((r) => r.ensemble.boundary).length;
  const counts: EnsembleCounts = {
    total_protocols: snapshot.protocols.length,
    pre_token_total: board.length,
    watchlist_count: board.filter((r) => r.tier === 'watchlist').length,
    above_floor_count: board.filter((r) => r.tier === 'above-floor').length,
    early_count: board.filter((r) => r.tier === 'early').length,
    excluded_derivative_count: evResult.counts.excluded_derivative_count - boundaryCount,
    live_token_count: evResult.counts.live_token_count,
    ev_excluded_count: evResult.counts.excluded_derivative_count,
    peer_universe: nPeer,
    ev_universe: nEv,
    boundary_count: boundaryCount,
  };

  const radar: EnsembleRadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: ENSEMBLE_VERSION,
    model_versions: { peer: peer.MODEL.version, ev: ev.MODEL_CONFIG.version, ensemble: ENSEMBLE_VERSION },
    model_config: ev.MODEL_CONFIG,
    calibration: evResult.calibration,
    peer_stats: {
      global_median: round4(peerResult.radar.global_multiple),
      global_peers: peerResult.radar.global_peers,
    },
    counts,
    rows: board.map(({ farm_steps: _steps, ...rest }) => rest),
    live: evResult.radar.live,
    excluded_sample: snapshot.protocols
      .filter((p) => !unionSlugs.has(p.slug))
      .map((p) => ({ p, cls: ev.classifyProtocol(p, watchlistSet, snapshot.floor_usd, liveIndex) }))
      .filter(({ cls }) => cls.status === 'excluded-derivative')
      .map(({ p, cls }) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason: cls.reason }))
      .sort((a, b) => b.tvl_usd - a.tvl_usd || cmpStr(a.slug, b.slug))
      .slice(0, 40),
  };

  return { board, radar, calibration: evResult.calibration, counts };
}

/** Self-check all gate invariants on the ensemble board before writing outputs. */
export function boardIssue(board: EnsembleRow[], snapshot: ev.Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return `board has ${board.length} rows (gate requires 100..4000)`;
  }
  const snapSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of board) {
    if (!snapSlugs.has(r.slug)) return `unknown protocol slug ${r.slug}`;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (!r.name.trim()) return `empty name for ${r.slug}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `invalid implied_value_usd for ${r.slug}: ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `${r.slug} has ${r.farm_steps.length} farm steps (must be 3..12)`;
    }
    for (const step of r.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `${r.slug} farm step length ${len} outside 20..600`;
    }
  }
  const missing = snapshot.watchlist.filter((s) => !seen.has(s));
  if (missing.length > 0) return `missing ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return `row ${i} has rank ${board[i]!.rank}, expected ${i + 1}`;
    if (i > 0 && board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} (${board[i]!.slug}) outranks row ${i} on implied_value_usd`;
    }
    if (i > 0 && board[i]!.ensemble.score > board[i - 1]!.ensemble.score) {
      return `row ${i + 1} (${board[i]!.slug}) outranks row ${i} on ensemble score`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'all rows share the same implied_value_usd';
  }
  return null;
}

/** Serialize dashboard data into an offline global script loaded via <script src="../data.js">. */
export function dataScript(radar: EnsembleRadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
