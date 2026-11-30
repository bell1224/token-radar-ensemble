// ev-hazard-1 — probability-weighted launch-EV model, re-authored for the ensemble entry.
//
// Where a peer-multiple model asks "what would this protocol be worth if it had a token",
// this model asks "what is the expected value of the token it may launch within a year".
// The pipeline has four stages, all fitted on the snapshot itself, no external data:
//
//   classify   Every protocol becomes pre-token, excluded-derivative or live-token under
//              transparent rules over the snapshot's ten fields (never a hardcoded name).
//   calibrate  A concave TVL->market-cap power law (alpha * TVL^beta) is fitted by trimmed
//              log-log OLS over the snapshot's live non-CEX protocols, together with the
//              snapshot-wide median 7-day TVL change.
//   score      Conditional launch FDV (power-law value grossed up by the TGE float, nudged
//              by market-relative momentum and multi-chain footprint) times a 12-month
//              launch hazard built from an age window, TVL readiness and inflow catalyst:
//              implied_value_usd = max(1, round(P(launch 12m) * V_launch)).
//   farm       Per-protocol participation economics (capital, gas, opportunity cost, hold
//              window, expected airdrop value, ROI) and a concrete six-step plan.

/** One protocol record, mirroring the ten fields carried by the sealed snapshot. */
export interface SnapshotProtocol {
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
}

/** The sealed snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Every tunable constant of the model, in one place. */
export interface ModelConfig {
  version: string;
  tge_float_ratio: number;
  momentum_weight: number;
  rel_growth_floor: number;
  rel_growth_cap: number;
  chain_log_weight: number;
  chain_mult_cap: number;
  hazard_peak_days: number;
  hazard_log_sigma: number;
  unknown_age_score: number;
  hazard_age_weight: number;
  hazard_tvl_weight: number;
  hazard_mom_weight: number;
  prob_floor: number;
  prob_span: number;
  airdrop_share: number;
  active_tvl_share: number;
  risk_free_apr: number;
  ols_trim_tail: number;
}

export const MODEL_CONFIG: ModelConfig = {
  version: 'ev-hazard-1',
  tge_float_ratio: 0.25,
  momentum_weight: 0.4,
  rel_growth_floor: -50,
  rel_growth_cap: 100,
  chain_log_weight: 0.08,
  chain_mult_cap: 1.25,
  hazard_peak_days: 365,
  hazard_log_sigma: 1.15,
  unknown_age_score: 0.45,
  hazard_age_weight: 0.45,
  hazard_tvl_weight: 0.35,
  hazard_mom_weight: 0.2,
  prob_floor: 0.12,
  prob_span: 0.68,
  airdrop_share: 0.06,
  active_tvl_share: 0.25,
  risk_free_apr: 0.045,
  ols_trim_tail: 0.1,
};

/** The fitted power law and market backdrop for one snapshot. */
export interface SnapshotCalibration {
  live_sample_total: number;
  live_sample_trimmed: number;
  ols_alpha: number;
  ols_beta: number;
  ols_r2: number;
  market_median_7d_pct: number;
}

export type TokenClassification = 'pre-token' | 'excluded-derivative' | 'live-token';
export type PreTokenTier = 'watchlist' | 'above-floor' | 'early';

/** The classifier's verdict for one protocol, with its reason in plain words. */
export interface ClassificationResult {
  status: TokenClassification;
  tier: PreTokenTier | null;
  reason: string;
}

/** Every intermediate quantity behind one protocol's launch EV. */
export interface ModelBreakdown {
  v_mcap_base_usd: number;
  v_fdv_base_usd: number;
  rel_growth_7d_pct: number;
  momentum_mult: number;
  chain_mult: number;
  v_launch_usd: number;
  age_days: number | null;
  s_age: number;
  s_tvl: number;
  s_mom: number;
  hazard_score: number;
  p_launch_12m: number;
}

/** What it costs a farmer to qualify, and what the position is worth in expectation. */
export interface FarmEconomics {
  primary_chain: string;
  secondary_chain: string | null;
  capital_usd: number;
  hold_days: number;
  weekly_tx_count: number;
  gas_cost_usd: number;
  opp_cost_usd: number;
  total_cost_usd: number;
  time_hours: number;
  airdrop_pool_ev_usd: number;
  farmer_gross_ev_usd: number;
  farmer_net_ev_usd: number;
  farmer_roi_pct: number;
  ev_per_hour_usd: number;
}

/** One step of a farm plan before it is flattened to a display string. */
export interface FarmStep {
  title: string;
  action: string;
  cost: string;
  time: string;
}

/** One ranked board row: the protocol, its score decomposition and its farm plan. */
export interface BoardRow {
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
  tier: PreTokenTier;
  on_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  p_launch_12m: number;
  v_launch_usd: number;
  model: ModelBreakdown;
  farm_economics: FarmEconomics;
  farm_steps: string[];
}

/** The dashboard's slimmer copy of a board row (no flattened farm steps). */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  tier: PreTokenTier;
  on_watchlist: boolean;
  implied_value_usd: number;
  v_launch_usd: number;
  p_launch_12m: number;
  model: ModelBreakdown;
  farm_economics: FarmEconomics;
}

/** A live-token protocol shown for reference, with its market-set MCap/TVL ratio. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  symbol: string | null;
  change_7d: number | null;
  mcap_tvl_ratio: number | null;
}

/** An excluded protocol and the rule that excluded it. */
export interface ExcludedRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reason: string;
}

/** Universe bookkeeping for the whole snapshot. */
export interface UniverseCounts {
  total_protocols: number;
  pre_token_total: number;
  watchlist_count: number;
  above_floor_count: number;
  early_count: number;
  excluded_derivative_count: number;
  live_token_count: number;
}

/** Everything the static dashboard needs, in one payload. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_config: ModelConfig;
  calibration: SnapshotCalibration;
  counts: UniverseCounts;
  rows: RadarRow[];
  live: LiveRow[];
  excluded_sample: ExcludedRow[];
}

/** Raised when the snapshot fails strict validation. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const MS_PER_DAY = 86_400_000;

/** Categories that are claims on another token, or an exchange itself. */
const DERIVATIVE_CATEGORIES: ReadonlySet<string> = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'Anchor BTC',
  'Decentralized BTC',
]);

/** A trailing version marker (V2, v1.5, 2.0 ...) marks a redeploy of an existing protocol. */
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** Words that give away a wrapped / staked / bridged derivative or a validator product. */
const DERIVATIVE_WORDS = /\b(wrapped|staked|staking|bridge|bridged|lst|lsd|lsts|lsds|validator)\b/i;
/** Names opening with an exchange brand are that exchange's own products. */
const EXCHANGE_BRAND =
  /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini|kucoin|gate|htx|bitstamp|crypto-com|robinhood|deribit|poloniex|bingx|bitvavo|bitunix|blofin|toobit|bydfi|coinstore|pionex|bitrue|coindcx|indodax|korbit|ourbit|valr|osl|hashkey)\b/i;
/** Ticker shapes of wrapped/staked forms of the major assets (wBTC, stETH, USDCx, ...). */
const WRAPPED_TICKER =
  /^((w|st|cb|b|m|e|r|x|s|gt|bg|t)(btc|eth|sol|usdc|usdt|hype|sui|bnb|avax|matic|ton|xrp)|(usdc|usdt|dai)(x|0|e|b))$/i;

/** Chains whose gas is priced in dollars rather than cents; plans budget accordingly. */
const EXPENSIVE_GAS_CHAINS: ReadonlySet<string> = new Set(['Ethereum', 'Bitcoin']);

const roundTo2 = (n: number): number => Math.round(n * 100) / 100;
const roundTo4 = (n: number): number => Math.round(n * 10_000) / 10_000;
const bound = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const compareSlug = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Whole days between listed_at and the snapshot date; null when a date is unusable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  const days = Math.floor((end - start) / MS_PER_DAY);
  return days < 0 ? 0 : days;
}

/** Namespaces owned by live-token protocols, used to spot their pre-token-looking siblings. */
export interface LiveNamespaceIndex {
  rootSlugs: Set<string>;
  firstTokens: Set<string>;
  symbols: Set<string>;
}

/**
 * Index the live side of the snapshot: every live slug, the first dash-segment of each
 * (kept when at least 4 chars, shorter ones are too generic to mean anything) and every
 * live symbol of length >= 3, lowercased.
 */
export function buildLiveNamespaceIndex(protocols: SnapshotProtocol[]): LiveNamespaceIndex {
  const rootSlugs = new Set<string>();
  const firstTokens = new Set<string>();
  const symbols = new Set<string>();
  for (const p of protocols) {
    const recordsToken = p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;
    if (!recordsToken) continue;
    rootSlugs.add(p.slug);
    const head = p.slug.split('-')[0] ?? '';
    if (head.length >= 4) firstTokens.add(head);
    if (p.symbol !== null && p.symbol.length >= 3) symbols.add(p.symbol.toLowerCase());
  }
  return { rootSlugs, firstTokens, symbols };
}

/**
 * Classify one protocol. Order of the tests matters:
 *   1. Anything already recording a token (gecko id, symbol or market cap) is live.
 *   2. Watchlist members are pre-token by construction of the sealed snapshot.
 *   3. Otherwise every exclusion rule that fires contributes a reason; a protocol with at
 *      least one reason is an excluded derivative. The two namespace-sharing rules only
 *      fire when nothing else has, since they are the weakest evidence.
 *   4. Survivors are pre-token, tiered by the snapshot floor.
 */
export function classifyProtocol(
  p: SnapshotProtocol,
  watchlistSet: Set<string>,
  floorUsd: number,
  liveIndex: LiveNamespaceIndex,
): ClassificationResult {
  if (p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null) {
    return { status: 'live-token', tier: null, reason: 'Token already recorded in DefiLlama snapshot' };
  }
  if (watchlistSet.has(p.slug)) {
    return {
      status: 'pre-token',
      tier: 'watchlist',
      reason: 'Sealed watchlist protocol (TVL >= floor, no token recorded)',
    };
  }

  const reasons: string[] = [];
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) {
    reasons.push(`excluded category (${p.category})`);
  }
  if (VERSION_SUFFIX.test(p.name)) {
    reasons.push('versioned deployment of an existing protocol');
  }
  if (DERIVATIVE_WORDS.test(p.name)) {
    reasons.push('wrapped, staked, bridged, or validator product name');
  }
  if (EXCHANGE_BRAND.test(p.name)) {
    reasons.push('centralized exchange branded product');
  }
  if (WRAPPED_TICKER.test(p.slug) || WRAPPED_TICKER.test(p.name)) {
    reasons.push('wrapped or staked asset ticker pattern');
  }

  const segments = p.slug.split('-');
  if (segments.length >= 2) {
    for (let k = 1; k < segments.length; k++) {
      const prefix = segments.slice(0, k).join('-');
      if (prefix.length >= 3 && liveIndex.rootSlugs.has(prefix)) {
        reasons.push(`sub-product of live-token protocol (${prefix})`);
        break;
      }
    }
    const head = segments[0] ?? '';
    if (reasons.length === 0 && head.length >= 4 && liveIndex.firstTokens.has(head)) {
      reasons.push(`shares root namespace with live-token protocol (${head})`);
    }
    if (reasons.length === 0 && head.length >= 3 && liveIndex.symbols.has(head)) {
      reasons.push(`shares ticker namespace with live-token symbol (${head.toUpperCase()})`);
    }
  }

  if (reasons.length > 0) {
    return { status: 'excluded-derivative', tier: null, reason: reasons.join('; ') };
  }
  const aboveFloor = p.tvl_usd >= floorUsd;
  return {
    status: 'pre-token',
    tier: aboveFloor ? 'above-floor' : 'early',
    reason: aboveFloor ? 'Independent pre-token protocol above floor' : 'Early pre-token protocol below floor',
  };
}

/**
 * Fit the snapshot's own TVL->MCap power law.
 *
 * The regression sample is every live non-CEX protocol with positive cap and TVL, sorted by
 * cap/TVL ratio and trimmed by cfg.ols_trim_tail on both ends so neither dust nor giants
 * set the slope. Beta is clamped to [0.35, 0.95] (concave, but not flat). With fewer than
 * five live samples the fit is meaningless and the model falls back to alpha 110, beta 0.65.
 * The market backdrop is the median 7-day change across all non-CEX protocols.
 */
export function calibrateFromSnapshot(snapshot: Snapshot, cfg: ModelConfig = MODEL_CONFIG): SnapshotCalibration {
  const liveNonCex = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX')
    .sort((a, b) => a.mcap_usd! / a.tvl_usd - b.mcap_usd! / b.tvl_usd || compareSlug(a.slug, b.slug));

  const weeklyChanges = snapshot.protocols
    .filter((p) => p.category !== 'CEX' && p.change_7d !== null && Number.isFinite(p.change_7d))
    .map((p) => p.change_7d as number)
    .sort((a, b) => a - b);
  let marketMedian = 0;
  if (weeklyChanges.length > 0) {
    const half = Math.floor(weeklyChanges.length / 2);
    marketMedian =
      weeklyChanges.length % 2 === 1
        ? weeklyChanges[half]!
        : (weeklyChanges[half - 1]! + weeklyChanges[half]!) / 2;
  }

  if (liveNonCex.length < 5) {
    return {
      live_sample_total: liveNonCex.length,
      live_sample_trimmed: liveNonCex.length,
      ols_alpha: 110.0,
      ols_beta: 0.65,
      ols_r2: 0,
      market_median_7d_pct: roundTo4(marketMedian),
    };
  }

  const lo = Math.floor(liveNonCex.length * cfg.ols_trim_tail);
  const hi = Math.ceil(liveNonCex.length * (1 - cfg.ols_trim_tail));
  const sample = liveNonCex.slice(lo, hi);

  const n = sample.length;
  const logTvl = sample.map((p) => Math.log(p.tvl_usd));
  const logCap = sample.map((p) => Math.log(p.mcap_usd!));
  const meanX = logTvl.reduce((acc, v) => acc + v, 0) / n;
  const meanY = logCap.reduce((acc, v) => acc + v, 0) / n;

  let covariance = 0;
  let variance = 0;
  for (let i = 0; i < n; i++) {
    const dx = logTvl[i]! - meanX;
    covariance += dx * (logCap[i]! - meanY);
    variance += dx * dx;
  }
  const fittedBeta = variance > 0 ? covariance / variance : 0.65;
  const beta = bound(fittedBeta, 0.35, 0.95);
  const intercept = meanY - beta * meanX;
  const alpha = Math.exp(intercept);

  let ssTotal = 0;
  let ssResidual = 0;
  for (let i = 0; i < n; i++) {
    const predicted = intercept + beta * logTvl[i]!;
    ssTotal += (logCap[i]! - meanY) ** 2;
    ssResidual += (logCap[i]! - predicted) ** 2;
  }
  const r2 = ssTotal > 0 ? Math.max(0, 1 - ssResidual / ssTotal) : 0;

  return {
    live_sample_total: liveNonCex.length,
    live_sample_trimmed: sample.length,
    ols_alpha: roundTo4(alpha),
    ols_beta: roundTo4(beta),
    ols_r2: roundTo4(r2),
    market_median_7d_pct: roundTo4(marketMedian),
  };
}

/**
 * Score one pre-token protocol.
 *
 * V_launch starts from the power law's market-cap estimate, grosses it up by the inverse
 * TGE float to a fully-diluted value, then applies two bounded multipliers: momentum from
 * the protocol's 7-day change relative to the market median (clamped to [-50, +100] points)
 * and a multi-chain footprint bonus of 8% per log chain, capped at 1.25x.
 *
 * The hazard mixes three sub-scores: s_age, a log-normal window peaking at one year of age
 * (very young protocols have not shipped enough, very old ones have had their chance);
 * s_tvl, log TVL readiness between $5M and $3.2B; s_mom, the same relative growth rescaled
 * to [0, 1]. P = prob_floor + prob_span * hazard.
 */
export function scoreProtocol(
  p: SnapshotProtocol,
  asOf: string,
  cal: SnapshotCalibration,
  cfg: ModelConfig = MODEL_CONFIG,
): { implied_value_usd: number; breakdown: ModelBreakdown } {
  const age = ageDays(asOf, p.listed_at);

  const baseCap = cal.ols_alpha * Math.pow(Math.max(1, p.tvl_usd), cal.ols_beta);
  const baseFdv = baseCap / cfg.tge_float_ratio;

  const relativeRaw = p.change_7d === null ? 0 : p.change_7d - cal.market_median_7d_pct;
  const relative = bound(relativeRaw, cfg.rel_growth_floor, cfg.rel_growth_cap);
  const momentumMult = 1 + cfg.momentum_weight * (relative / 100);

  const chainCount = Math.max(1, p.chains.length);
  const chainMult = Math.min(cfg.chain_mult_cap, 1 + cfg.chain_log_weight * Math.log(1 + chainCount));

  const vLaunch = baseFdv * momentumMult * chainMult;

  let sAge: number;
  if (age === null) {
    sAge = cfg.unknown_age_score;
  } else {
    const logAgeGap = Math.log(Math.max(30, age)) - Math.log(cfg.hazard_peak_days);
    sAge = Math.exp(-Math.pow(logAgeGap, 2) / (2 * cfg.hazard_log_sigma * cfg.hazard_log_sigma));
  }
  const sTvl = bound((Math.log10(Math.max(1, p.tvl_usd)) - 6.7) / 2.8, 0, 1);
  const sMom = bound(0.5 + relative / 60, 0, 1);
  const hazard = cfg.hazard_age_weight * sAge + cfg.hazard_tvl_weight * sTvl + cfg.hazard_mom_weight * sMom;
  const pLaunch = cfg.prob_floor + cfg.prob_span * hazard;

  return {
    implied_value_usd: Math.max(1, Math.round(pLaunch * vLaunch)),
    breakdown: {
      v_mcap_base_usd: Math.round(baseCap),
      v_fdv_base_usd: Math.round(baseFdv),
      rel_growth_7d_pct: roundTo2(relative),
      momentum_mult: roundTo4(momentumMult),
      chain_mult: roundTo4(chainMult),
      v_launch_usd: Math.round(vLaunch),
      age_days: age,
      s_age: roundTo4(sAge),
      s_tvl: roundTo4(sTvl),
      s_mom: roundTo4(sMom),
      hazard_score: roundTo4(hazard),
      p_launch_12m: roundTo4(pLaunch),
    },
  };
}

/**
 * Choose the chains a farm plan runs on: the first chain that is not in the expensive-gas
 * set becomes primary (falling back to the first listed chain), and the first chain that
 * differs from primary becomes the secondary, if any.
 */
export function selectFarmChains(chains: string[]): { primary: string; secondary: string | null } {
  if (chains.length === 0) return { primary: 'its main chain', secondary: null };
  const cheap = chains.filter((c) => !EXPENSIVE_GAS_CHAINS.has(c));
  const primary = cheap.length > 0 ? cheap[0]! : chains[0]!;
  const secondary = chains.find((c) => c !== primary) ?? null;
  return { primary, secondary };
}

/** Suggested working capital by TVL band: $200 / $300 / $500 / $1,000. */
export function recommendedCapital(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 1000;
  if (tvlUsd >= 100_000_000) return 500;
  if (tvlUsd >= 25_000_000) return 300;
  return 200;
}

/** Suggested hold window by age: younger protocols need longer to prove the wallet stayed. */
export function recommendedHoldDays(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/**
 * Farmer economics for one protocol.
 *
 * Gas is a setup fee plus one transaction per week of the hold, priced at the expensive
 * schedule ($14 + $3.50/week) on Ethereum/Bitcoin and the cheap one ($2 + $0.50/week)
 * elsewhere. Opportunity cost is the risk-free APR on the working capital over the hold.
 * The gross EV assumes the airdrop pool is cfg.airdrop_share of the implied value and the
 * farmer's share of it is their capital over the actively-farmed TVL (cfg.active_tvl_share
 * of total TVL). Net EV subtracts both costs; ROI is measured on capital plus gas.
 */
export function computeFarmEconomics(
  p: SnapshotProtocol,
  age: number | null,
  impliedValueUsd: number,
  cfg: ModelConfig = MODEL_CONFIG,
): FarmEconomics {
  const { primary, secondary } = selectFarmChains(p.chains);
  const capital = recommendedCapital(p.tvl_usd);
  const holdDays = recommendedHoldDays(age);
  const weeks = Math.ceil(holdDays / 7);

  const expensive = EXPENSIVE_GAS_CHAINS.has(primary);
  const setupGas = expensive ? 14 : 2;
  const weeklyGas = expensive ? 3.5 : 0.5;
  const gasCost = roundTo2(setupGas + weeks * weeklyGas);
  const oppCost = roundTo2(capital * cfg.risk_free_apr * (holdDays / 365));
  const totalCost = roundTo2(gasCost + oppCost);
  const timeHours = roundTo2(0.5 + weeks * 0.15 + 0.25);

  const poolEv = Math.round(cfg.airdrop_share * impliedValueUsd);
  const activeTvl = Math.max(1, cfg.active_tvl_share * p.tvl_usd);
  const grossEv = roundTo2(poolEv * (capital / activeTvl));
  const netEv = roundTo2(grossEv - totalCost);
  const roiPct = roundTo2((netEv / (capital + gasCost)) * 100);
  const evPerHour = roundTo2(netEv / Math.max(0.25, timeHours));

  return {
    primary_chain: primary,
    secondary_chain: secondary,
    capital_usd: capital,
    hold_days: holdDays,
    weekly_tx_count: weeks,
    gas_cost_usd: gasCost,
    opp_cost_usd: oppCost,
    total_cost_usd: totalCost,
    time_hours: timeHours,
    airdrop_pool_ev_usd: poolEv,
    farmer_gross_ev_usd: grossEv,
    farmer_net_ev_usd: netEv,
    farmer_roi_pct: roiPct,
    ev_per_hour_usd: evPerHour,
  };
}

/** The category-specific core action of a farm plan, matched on the lowercased category. */
function coreActionFor(p: SnapshotProtocol, econ: FarmEconomics): string {
  const cat = (p.category ?? '').toLowerCase();
  const cap = econ.capital_usd;
  const chain = econ.primary_chain;
  if (cat.includes('curator') || cat.includes('allocator')) {
    return `Deposit $${cap} of USDC or ETH into ${p.name}'s flagship curated vault on ${chain} and hold the vault receipt shares without withdrawing.`;
  }
  if (cat.includes('lend') || cat.includes('cdp') || cat.includes('collateral')) {
    return `Supply $${cap} of USDC as collateral on ${p.name} (${chain}) and borrow 20% against it to register both lender and borrower activity.`;
  }
  if (cat.includes('dex') || cat.includes('liquidity manager') || cat.includes('farm')) {
    return `Provide $${cap} into ${p.name}'s deepest stable or blue-chip liquidity pool on ${chain} and route two small organic swaps.`;
  }
  if (cat.includes('perpetual') || cat.includes('derivative') || cat.includes('options')) {
    return `Deposit $${cap} of USDC margin on ${p.name} (${chain}), open a low-leverage hedged position, and build steady weekly trading volume.`;
  }
  if (cat.includes('basis') || cat.includes('yield') || cat.includes('stablecoin')) {
    return `Mint or stake $${cap} into ${p.name}'s yield-bearing vault on ${chain} and enable points tracking if offered.`;
  }
  if (cat.includes('rwa')) {
    return `Complete onboarding if required, mint $${cap} of ${p.name}'s tokenized yield asset on ${chain}, and hold it in your farming wallet.`;
  }
  if (cat.includes('prediction')) {
    return `Fund $${cap} on ${p.name} (${chain}) and place balanced limit orders across three liquid markets to build volume and maker history.`;
  }
  if (cat.includes('restak') || cat.includes('staking')) {
    return `Delegate $${cap} of native staking collateral through ${p.name} on ${chain} and keep the delegated receipt untouched.`;
  }
  if (cat.includes('insurance')) {
    return `Underwrite or purchase $${cap} of active protocol cover through ${p.name} on ${chain} and retain the active policy position.`;
  }
  if (cat.includes('payment') || cat.includes('card') || cat.includes('chain')) {
    return `Bridge and maintain $${cap} of active liquidity on ${p.name} (${chain}) while executing recurring native transfers.`;
  }
  return `Deploy $${cap} of USDC into ${p.name}'s primary contract on ${chain} and keep the receipt position active.`;
}

/**
 * Assemble the six-step plan: isolate a wallet, establish the core position, broaden the
 * footprint (a mirrored interaction on the secondary chain when there is one), keep a
 * weekly cadence for the whole hold, hold through snapshot windows, then verify and unwind.
 * All prices inside the steps come from the same economics object the row reports.
 */
export function buildFarmSteps(p: SnapshotProtocol, econ: FarmEconomics): FarmStep[] {
  const primaryExpensive = EXPENSIVE_GAS_CHAINS.has(econ.primary_chain);
  const secondaryExpensive = econ.secondary_chain !== null && EXPENSIVE_GAS_CHAINS.has(econ.secondary_chain);
  const setupGasText = primaryExpensive ? '$14.00' : '$2.00';
  const weeklyGasAmount = primaryExpensive ? 3.5 : 0.5;
  const weeklyGasText = `$${weeklyGasAmount.toFixed(2)}`;
  const broadenGasText = secondaryExpensive ? '$4.00' : weeklyGasText;
  const totalWeeklyGasText = (econ.weekly_tx_count * weeklyGasAmount).toFixed(2);

  const broadenAction =
    econ.secondary_chain !== null
      ? `Mirror a small 10% ($${Math.round(econ.capital_usd * 0.1)}) interaction on ${econ.secondary_chain} so your wallet qualifies for multi-chain loyalty multipliers.`
      : `Interact with a second contract surface on ${p.name} (${econ.primary_chain}), such as claiming accrued yield or rebalancing 10% of the position.`;

  return [
    {
      title: 'Isolate a dedicated farming wallet',
      action: `Create a clean hardware-backed or fresh EOA wallet funded with $${econ.capital_usd} plus gas on ${econ.primary_chain}, avoiding direct transfers from other farming wallets.`,
      cost: `${primaryExpensive ? '$4.00' : '$1.00'} bridge/funding gas`,
      time: '10 minutes',
    },
    {
      title: 'Establish core qualifying position',
      action: coreActionFor(p, econ),
      cost: `$${econ.capital_usd} working capital + ~${setupGasText} setup gas`,
      time: '15 minutes',
    },
    {
      title: 'Broaden contract & chain footprint',
      action: broadenAction,
      cost: `~${broadenGasText} extra gas (reuses allocated capital)`,
      time: '10 minutes',
    },
    {
      title: 'Maintain weekly organic cadence',
      action: `Execute one qualifying transaction per week (${econ.weekly_tx_count} weeks total) on ${p.name} — compound yield, adjust collateral, or rotate a small swap to avoid single-tx Sybil filters.`,
      cost: `~${weeklyGasText}/week (~$${totalWeeklyGasText} total gas)`,
      time: `10 minutes/week (${econ.time_hours.toFixed(2)}h total plan time)`,
    },
    {
      title: 'Hold through snapshot windows',
      action: `Keep the $${econ.capital_usd} position open for at least ${econ.hold_days} consecutive days so time-weighted TVL points accumulate across multiple snapshot epochs.`,
      cost: `~$${econ.opp_cost_usd.toFixed(2)} capital opportunity cost at 4.5% APR`,
      time: `${econ.hold_days} days passive hold`,
    },
    {
      title: 'Verify eligibility & unwind safely',
      action: `Record every tx hash and deposit date in a local log, verify TGE eligibility only on ${p.name}'s official domain before claiming, and unwind principal after snapshot confirmation.`,
      cost: `${primaryExpensive ? '$6.00' : '$0.50'} exit/claim gas (total est. cost $${econ.total_cost_usd.toFixed(2)})`,
      time: '15 minutes',
    },
  ];
}

/** Flatten a step to one display string, clamped to the gate's 20..600 character window. */
export function formatFarmStep(step: FarmStep): string {
  let text = `${step.title}: ${step.action} Cost: ${step.cost}. Time: ${step.time}.`;
  if (text.length > 600) text = `${text.slice(0, 596)}...`;
  if (text.length < 20) text = `${text} Maintain the position and log all transactions.`;
  return text;
}

/**
 * Run the full model over one snapshot.
 *
 * Protocols are partitioned in snapshot order, scored, and ranked by implied value
 * descending with slug ascending as the only tie-break. The dashboard payload additionally
 * carries the forty largest live protocols (exchanges excluded) and the forty largest
 * excluded derivatives, each with the reason it was kept off the board.
 */
export function buildRadar(
  snapshot: Snapshot,
  cfg: ModelConfig = MODEL_CONFIG,
): { board: BoardRow[]; radar: RadarData; calibration: SnapshotCalibration; counts: UniverseCounts } {
  const watchlistSet = new Set(snapshot.watchlist);
  const liveIndex = buildLiveNamespaceIndex(snapshot.protocols);
  const calibration = calibrateFromSnapshot(snapshot, cfg);

  const preToken: { p: SnapshotProtocol; tier: PreTokenTier }[] = [];
  const liveProtocols: SnapshotProtocol[] = [];
  const excluded: ExcludedRow[] = [];

  for (const p of snapshot.protocols) {
    const verdict = classifyProtocol(p, watchlistSet, snapshot.floor_usd, liveIndex);
    if (verdict.status === 'pre-token' && verdict.tier !== null) {
      preToken.push({ p, tier: verdict.tier });
    } else if (verdict.status === 'live-token') {
      liveProtocols.push(p);
    } else {
      excluded.push({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason: verdict.reason });
    }
  }

  const scored = preToken.map(({ p, tier }) => {
    const { implied_value_usd, breakdown } = scoreProtocol(p, snapshot.as_of, calibration, cfg);
    const econ = computeFarmEconomics(p, breakdown.age_days, implied_value_usd, cfg);
    const steps = buildFarmSteps(p, econ).map(formatFarmStep);
    return { p, tier, implied_value_usd, breakdown, econ, steps };
  });
  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || compareSlug(a.p.slug, b.p.slug));

  const board: BoardRow[] = scored.map((s, idx) => ({
    rank: idx + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    tier: s.tier,
    on_watchlist: s.tier === 'watchlist',
    age_days: s.breakdown.age_days,
    implied_value_usd: s.implied_value_usd,
    p_launch_12m: s.breakdown.p_launch_12m,
    v_launch_usd: s.breakdown.v_launch_usd,
    model: s.breakdown,
    farm_economics: s.econ,
    farm_steps: s.steps,
  }));

  const live: LiveRow[] = liveProtocols
    .filter((p) => p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || compareSlug(a.slug, b.slug))
    .slice(0, 40)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      symbol: p.symbol,
      change_7d: p.change_7d,
      mcap_tvl_ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? roundTo4(p.mcap_usd / p.tvl_usd) : null,
    }));

  const excludedSample = excluded
    .slice()
    .sort((a, b) => b.tvl_usd - a.tvl_usd || compareSlug(a.slug, b.slug))
    .slice(0, 40);

  const counts: UniverseCounts = {
    total_protocols: snapshot.protocols.length,
    pre_token_total: board.length,
    watchlist_count: board.filter((r) => r.tier === 'watchlist').length,
    above_floor_count: board.filter((r) => r.tier === 'above-floor').length,
    early_count: board.filter((r) => r.tier === 'early').length,
    excluded_derivative_count: excluded.length,
    live_token_count: liveProtocols.length,
  };

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_config: cfg,
    calibration,
    counts,
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      age_days: r.age_days,
      tier: r.tier,
      on_watchlist: r.on_watchlist,
      implied_value_usd: r.implied_value_usd,
      v_launch_usd: r.v_launch_usd,
      p_launch_12m: r.p_launch_12m,
      model: r.model,
      farm_economics: r.farm_economics,
    })),
    live,
    excluded_sample: excludedSample,
  };

  return { board, radar, calibration, counts };
}

/**
 * Parse and strictly validate the snapshot. Header fields are type-checked, and every
 * protocol row is rebuilt with per-field coercion: non-string optional fields become null,
 * a non-array chains field becomes an empty list, non-finite numbers become null. Rows
 * lacking a usable slug, name or finite TVL are rejected outright.
 */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json must be a JSON object');
  }
  const doc = raw as Record<string, unknown>;
  if (typeof doc.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) {
    throw new SnapshotError('snapshot.json is missing a valid as_of date');
  }
  if (typeof doc.source !== 'string') throw new SnapshotError('snapshot.json is missing source');
  if (typeof doc.floor_usd !== 'number' || !Number.isSafeInteger(doc.floor_usd) || doc.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json is missing a positive integer floor_usd');
  }
  if (!Array.isArray(doc.protocols)) throw new SnapshotError('snapshot.json is missing protocols array');
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json is missing watchlist array of slugs');
  }

  const finiteOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const stringOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

  const protocols: SnapshotProtocol[] = doc.protocols.map((entry, i) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new SnapshotError(`protocol ${i} is not an object`);
    }
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`protocol ${i} is missing slug, name, or finite tvl_usd`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: stringOrNull(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: finiteOrNull(p.change_7d),
      mcap_usd: finiteOrNull(p.mcap_usd),
      listed_at: stringOrNull(p.listed_at),
      gecko_id: stringOrNull(p.gecko_id),
      symbol: stringOrNull(p.symbol),
    };
  });

  return {
    as_of: doc.as_of,
    source: doc.source,
    floor_usd: doc.floor_usd,
    protocols,
    watchlist: doc.watchlist as string[],
  };
}

/**
 * Gate self-check: returns the first defect found, or null for a valid board.
 * Covers board size, slug provenance and uniqueness, non-empty names, whole-dollar implied
 * values within the sanity ceiling, farm-step count and length bounds, full watchlist
 * coverage, the rank sequence, non-increasing implied values, and a non-degenerate board.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return `board has ${board.length} rows (gate requires 100..4000)`;
  }
  const knownSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of board) {
    if (!knownSlugs.has(r.slug)) return `unknown protocol slug ${r.slug}`;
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
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'all rows share the same implied_value_usd';
  }
  return null;
}

/** Render the dashboard payload as the script the static page loads offline. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
