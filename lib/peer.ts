// peer-multiple-1 — the category peer-multiple model, re-authored for the ensemble entry.
//
// Idea in one paragraph: the snapshot itself is the only price source. Protocols that already
// have a token show what the market pays for a dollar of TVL in their category; a pre-token
// protocol in the same category is priced at that category's median market-cap/TVL multiple,
// pulled toward the all-market median when the category offers only a handful of peers. Two
// mild adjustments follow: a momentum factor from the last 7 days of TVL change (bounded, so
// one hot week cannot dominate) and a seasoning factor that credits protocols which have
// operated for years without a token. Every output row keeps the inputs of its own price —
// the multiple, the peer count behind it and both factors — so the arithmetic is auditable.
//
// The universe is every protocol that records no token on DefiLlama and is not itself a
// wrapped / staked / bridged / exchange-run derivative of something that already trades.
// The snapshot watchlist is a floor for this universe, not a ceiling: the same genuineness
// test is applied to smaller protocols below the floor.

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

/** The sealed snapshot document as this model consumes it. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Raised when the snapshot cannot be scored by this model at all. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const MS_PER_DAY = 86_400_000;

/** Categories whose product is, by construction, a claim on some other token. */
const DERIVATIVE_CATEGORIES: ReadonlySet<string> = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** A name opening with one of these brands marks the exchange's own shelf product. */
const EXCHANGE_BRAND_PREFIXES: readonly string[] = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
];

const WRAPPED_WORD_PATTERN = /\b(wrapped|staked|staking)\b/i;
const VERSION_SUFFIX_PATTERN = /\s(V2|v2|V3|v3|2\.0|3\.0)$/;

/** True when DefiLlama records neither a gecko id nor a symbol for the protocol. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/**
 * True when the protocol is a derivative shelf item: a category that wraps another token,
 * a name advertising a wrapped/staked form, a versioned redeploy suffix, or a product
 * branded by a centralised exchange.
 */
export function isProductOfAnother(p: SnapshotProtocol): boolean {
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return true;
  if (WRAPPED_WORD_PATTERN.test(p.name)) return true;
  if (VERSION_SUFFIX_PATTERN.test(p.name)) return true;
  for (const brand of EXCHANGE_BRAND_PREFIXES) {
    if (p.name.startsWith(brand)) return true;
  }
  return false;
}

/** The universe test: no token recorded, and not a product of something that has one. */
export function isGenuinePreToken(p: SnapshotProtocol): boolean {
  return recordsNoToken(p) && !isProductOfAnother(p);
}

/** Whole days between listed_at and the snapshot date; null when a date is unusable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  const days = Math.floor((end - start) / MS_PER_DAY);
  return days < 0 ? 0 : days;
}

/** Middle value of a non-empty numeric list (mean of the two middles for even counts). */
function middleValue(values: number[]): number {
  const ordered = values.slice().sort((x, y) => x - y);
  const half = Math.floor(ordered.length / 2);
  if (ordered.length % 2 === 1) return ordered[half]!;
  return (ordered[half - 1]! + ordered[half]!) / 2;
}

/** How the market prices one TVL dollar inside a single category. */
export interface PeerStat {
  category: string;
  peers: number;
  raw_median: number;
  multiple: number;
  source: 'category' | 'global';
}

/**
 * Derive the multiple table from the snapshot's tokenised protocols.
 *
 * Each category with at least three tokenised peers earns its own multiple: its raw median
 * shrunk toward the global median with weight n / (n + 2). Thinner categories fall back to
 * the global median outright and are flagged source 'global' so the row can say so.
 */
export function peerMultiples(snapshot: Snapshot): { byCategory: Map<string, PeerStat>; globalMedian: number; globalPeers: number } {
  const ratiosByCategory = new Map<string, number[]>();
  const everyRatio: number[] = [];

  for (const p of snapshot.protocols) {
    if (recordsNoToken(p)) continue;
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    everyRatio.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const bucket = ratiosByCategory.get(key);
    if (bucket === undefined) ratiosByCategory.set(key, [ratio]);
    else bucket.push(ratio);
  }

  const globalMedian = everyRatio.length > 0 ? middleValue(everyRatio) : 0.2;

  const byCategory = new Map<string, PeerStat>();
  for (const [category, ratios] of ratiosByCategory) {
    const raw = middleValue(ratios);
    if (ratios.length < 3) {
      byCategory.set(category, { category, peers: ratios.length, raw_median: raw, multiple: globalMedian, source: 'global' });
    } else {
      const trust = ratios.length / (ratios.length + 2);
      byCategory.set(category, {
        category,
        peers: ratios.length,
        raw_median: raw,
        multiple: raw * trust + globalMedian * (1 - trust),
        source: 'category',
      });
    }
  }
  return { byCategory, globalMedian, globalPeers: everyRatio.length };
}

/** Fixed model weights, identical for every protocol and printed on the dashboard. */
export const MODEL = {
  momentum_weight: 0.3,
  momentum_scale: 30,
  seasoning_floor: 0.85,
  seasoning_range: 0.3,
  seasoning_days: 1460,
  version: 'peer-multiple-1',
};

/** The full price decomposition of one pre-token protocol. */
export interface Valuation {
  implied_value_usd: number;
  peer_multiple: number;
  peers: number;
  multiple_source: 'category' | 'global';
  momentum: number;
  seasoning: number;
  age_days: number | null;
}

/**
 * Price one protocol: tvl x category multiple, adjusted by momentum and seasoning.
 * Momentum clamps the weekly change to [-80, +200] before the tanh so outliers stay bounded;
 * seasoning interpolates from 0.85 (brand new) to 1.15 (four years or older), with an
 * unknown listing date scoring a neutral 1.
 */
export function valueProtocol(p: SnapshotProtocol, asOf: string, peers: ReturnType<typeof peerMultiples>): Valuation {
  const stat = peers.byCategory.get(p.category ?? 'Uncategorised');
  const multiple = stat === undefined ? peers.globalMedian : stat.multiple;
  const age = ageDays(asOf, p.listed_at);

  const weekly = p.change_7d === null ? 0 : Math.min(200, Math.max(-80, p.change_7d));
  const momentum = 1 + MODEL.momentum_weight * Math.tanh(weekly / MODEL.momentum_scale);

  let seasoning: number;
  if (age === null) {
    seasoning = 1;
  } else {
    const cappedAge = Math.min(age, MODEL.seasoning_days);
    seasoning = MODEL.seasoning_floor + (cappedAge / MODEL.seasoning_days) * MODEL.seasoning_range;
  }

  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentum * seasoning));
  return {
    implied_value_usd: implied,
    peer_multiple: multiple,
    peers: stat === undefined ? 0 : stat.peers,
    multiple_source: stat === undefined ? 'global' : stat.source,
    momentum,
    seasoning,
    age_days: age,
  };
}

/** One ranked board row together with the numbers that produced its price. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  peer_multiple: number;
  peers: number;
  multiple_source: 'category' | 'global';
  momentum: number;
  seasoning: number;
  farm_steps: string[];
}

/** A tokenised protocol shown for reference: market-set value, never model output. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the static dashboard needs, in one payload. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  universe_size: number;
  watchlist_size: number;
  live_size: number;
  global_multiple: number;
  global_peers: number;
  categories: PeerStat[];
  rows: BoardRow[];
  live: LiveRow[];
}

/** Parse the snapshot text and check the three top-level fields this model relies on. */
export function parseSnapshot(text: string): Snapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SnapshotError('the snapshot is not JSON');
  }
  const doc = parsed as Partial<Snapshot>;
  if (typeof doc.as_of !== 'string' || !Array.isArray(doc.protocols) || !Array.isArray(doc.watchlist)) {
    throw new SnapshotError('the snapshot lacks as_of, protocols or watchlist');
  }
  return doc as Snapshot;
}

/**
 * Build the ranked board plus the dashboard payload.
 * Ranking: implied value descending, then TVL descending, then slug ascending.
 * The live list is the thirty largest tokenised protocols by market cap.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const peerTable = peerMultiples(snapshot);
  const watched = new Set(snapshot.watchlist);

  const board: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (!isGenuinePreToken(p)) continue;
    const v = valueProtocol(p, snapshot.as_of, peerTable);
    board.push({
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: v.age_days,
      watchlist: watched.has(p.slug),
      implied_value_usd: v.implied_value_usd,
      peer_multiple: v.peer_multiple,
      peers: v.peers,
      multiple_source: v.multiple_source,
      momentum: v.momentum,
      seasoning: v.seasoning,
      farm_steps: farmSteps(p),
    });
  }
  board.sort((x, y) => y.implied_value_usd - x.implied_value_usd || y.tvl_usd - x.tvl_usd || x.slug.localeCompare(y.slug));
  board.forEach((row, index) => {
    row.rank = index + 1;
  });

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !recordsNoToken(p) && p.mcap_usd !== null)
    .sort((x, y) => (y.mcap_usd ?? 0) - (x.mcap_usd ?? 0))
    .slice(0, 30)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));

  const categories = Array.from(peerTable.byCategory.values()).sort((x, y) => y.peers - x.peers);

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL.version,
    universe_size: board.length,
    watchlist_size: snapshot.watchlist.length,
    live_size: live.length,
    global_multiple: peerTable.globalMedian,
    global_peers: peerTable.globalPeers,
    categories,
    rows: board,
    live,
  };
  return { board, radar };
}

/** Render the dashboard payload as the script tag content the static page loads. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR_DATA = ${JSON.stringify(radar)};\n`;
}

/**
 * Gate self-check: returns the first defect found, or null for a valid board.
 * Covers board size, slug provenance and uniqueness, rank sequence, positive whole-dollar
 * values that never rise as rank ascends, farm-step count and length bounds, and full
 * watchlist coverage.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100..4000`;
  const knownSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const [i, row] of board.entries()) {
    if (!knownSlugs.has(row.slug)) return `row ${i + 1}: slug ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `row ${i + 1}: slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i + 1}: rank is ${row.rank}, not ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `row ${i + 1}: implied value is not a positive whole number`;
    }
    if (i > 0 && row.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1}: implied value rises as rank ascends`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${i + 1}: ${row.farm_steps.length} farm steps, outside 3..12`;
    }
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${i + 1}: a farm step is ${len} characters, outside 20..600`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  return null;
}

/** Short dollar formatting used inside farm plans: $950, $340K, $1.2M, $1.23B. */
export function money(usd: number): string {
  if (usd >= 1e9) return `$${(usd / 1e9).toFixed(2)}B`;
  if (usd >= 1e6) return `$${(usd / 1e6).toFixed(1)}M`;
  if (usd >= 1e3) return `$${Math.round(usd / 1e3)}K`;
  return `$${usd}`;
}

/** The chain a plan starts from, plus a suffix noting any additional chains. */
function leadChain(p: SnapshotProtocol): { first: string; more: string } {
  const first = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const extra = p.chains.length - 1;
  const more = extra > 0 ? ` (it also runs on ${extra} more chain${extra === 1 ? '' : 's'})` : '';
  return { first, more };
}

/** Honest per-chain fee expectation, phrased for the chain family in question. */
function feeNote(chain: string): string {
  if (/ethereum/i.test(chain)) return 'budget $5-$40 a transaction in gas on Ethereum mainnet, less in quiet hours';
  if (/solana/i.test(chain)) return 'gas on Solana is under a cent a transaction, so cost is the capital, not the fees';
  if (/bitcoin/i.test(chain)) return 'budget $1-$10 a transaction in Bitcoin fees and one confirmation wait of about 10 minutes';
  return `gas on ${chain} is typically a few cents to $2 a transaction`;
}

/**
 * The per-protocol farm plan. Five shared steps (open, verify, cadence, track, exit) frame
 * two category-specific action steps; a Chain plan replaces the opening step with a bridge
 * step and drops the tracking step. No step promises a token: the plan only describes how
 * to be a genuine early user if one is ever issued.
 */
export function farmSteps(p: SnapshotProtocol): string[] {
  const { first, more } = leadChain(p);
  const gas = feeNote(first);
  const tvl = money(p.tvl_usd);
  const cat = p.category ?? 'Protocol';

  const open = `Open ${p.name} on ${first}${more} and connect a wallet you control; use a fresh wallet for farming so the activity is easy to track. Setup takes about 10 minutes and ${gas}.`;
  const verify = `Before depositing anything, read ${p.name}'s docs and check its audits and its TVL trend: it holds ${tvl} today. Spend 20 minutes on this; a protocol with no token has no market to catch you if the contracts fail.`;
  const cadence = `Put a recurring 10-minute slot in your week to repeat the core action and claim any points, receipts or loyalty balances ${p.name} issues; consistent weeks count for more than one large deposit in almost every points program.`;
  const track = `Keep a simple log of every deposit, withdrawal and fee you pay in ${p.name}, with dates and transaction hashes. If a token is ever issued, snapshots are usually taken without warning, and a clean history is what you can prove. This costs nothing but the 2 minutes a line.`;
  const exit = `Set your exit rule now: withdraw if TVL falls by half, if the team goes quiet for a month, or if a token is announced with terms that exclude your activity. Review the position monthly, 15 minutes, and never farm with money you cannot leave locked for 6 months.`;

  switch (cat) {
    case 'Dexs':
      return [
        open,
        verify,
        `Swap a small amount ($50-$200) through ${p.name}'s main pairs on ${first} once a week for 6-8 weeks; vary the pairs and sizes so the activity reads as use, not wash volume. Cost: the swap fees plus ${gas}.`,
        `Provide liquidity to one main pair with $500-$2,000 split evenly on both sides, and leave it for at least a month; check the position weekly for impermanent loss, 10 minutes a check. Cost: the deposit plus gas to enter and exit.`,
        cadence,
        exit,
      ];
    case 'Lending':
      return [
        open,
        verify,
        `Supply $200-$1,000 of a major asset (ETH or a dollar stablecoin) to ${p.name} on ${first} and leave it supplied; supplying is the activity lending protocols reward first. Cost: one deposit's gas, and your capital is at work the whole time.`,
        `Borrow no more than 30% against the position for a week, repay in full, and repeat once a month: it shows both sides of the market without risking liquidation. Keep the health factor above 1.6 and check it twice a week, 5 minutes a check.`,
        cadence,
        exit,
      ];
    case 'CDP':
      return [
        open,
        verify,
        `Open a small vault in ${p.name} on ${first}: deposit $300-$1,000 of collateral and mint no more than 40% of its value in the protocol's stablecoin, so a 30% market drop cannot liquidate you. Cost: the vault's gas plus the stability fee while it runs.`,
        `Use the minted stablecoin inside the same ecosystem (a swap or a lending deposit) once, then repay and close the vault after 4-6 weeks; a full open-use-close cycle is the strongest usage signal. Check the collateral ratio weekly, 5 minutes.`,
        cadence,
        exit,
      ];
    case 'Derivatives':
      return [
        open,
        verify,
        `Trade small on ${p.name} on ${first}: $20-$50 of margin per position, one or two trades a week for 6 weeks, closing every position the same day. Volume and consistency are what a derivatives venue can measure; size is not. Cost: trading fees plus funding, roughly $1-$5 a trade.`,
        `Try each order type the venue offers once (market, limit, stop) and one advanced feature such as a sub-account or its API; breadth of use is cheap to show now and hard to fake later. About 30 minutes in total.`,
        cadence,
        exit,
      ];
    case 'Yield':
    case 'Yield Aggregator':
      return [
        open,
        verify,
        `Deposit $200-$1,000 into ${p.name}'s main vault on ${first} and hold for at least 8 weeks; yield vaults measure time-weighted balances, so an early, steady deposit outweighs a large late one. Cost: deposit and withdrawal gas, plus the vault's performance fee on yield only.`,
        `Split a second, smaller deposit across a different vault or strategy in ${p.name} so your history covers more than one product, and harvest or compound the yield once a month, 10 minutes.`,
        cadence,
        exit,
      ];
    case 'Risk Curators':
      return [
        open,
        verify,
        `Allocate $200-$1,000 to one curated vault in ${p.name} on ${first} and read the curator's strategy note before you do: who curates it, what collateral it accepts, what the caps are. Choosing deliberately is the activity; 20 minutes of reading, then one deposit.`,
        `Rebalance once a quarter or when the curator changes the strategy, and withdraw in full once to complete a cycle before re-depositing; curators can see full-cycle users. Cost: gas on each move, ${gas}.`,
        cadence,
        exit,
      ];
    case 'Onchain Capital Allocator':
      return [
        open,
        verify,
        `Deposit $200-$1,000 into ${p.name}'s main allocation product on ${first} and leave it for a full quarter; allocators report time-weighted balances to the protocols underneath, so duration is the signal. Cost: one deposit's gas and the product's management fee.`,
        `Read the allocator's allocation report each month (15 minutes) and note which underlying protocols receive your capital: farming the allocator often makes you an early user of those protocols too.`,
        cadence,
        exit,
      ];
    case 'RWA':
      return [
        open,
        verify,
        `Complete ${p.name}'s onboarding on ${first} first: real-world-asset products often need KYC or an allowlist before any deposit counts, and finishing it early puts you ahead of the crowd that arrives at a launch. Budget 20-30 minutes and have an ID document ready.`,
        `Make a first deposit of $250-$1,000 into the main RWA product and hold it through at least one full yield or reporting cycle (usually a month or a quarter); RWA positions are measured in completed cycles, not clicks. Cost: the deposit plus ${gas}.`,
        cadence,
        exit,
      ];
    case 'Basis Trading':
      return [
        open,
        verify,
        `Deposit $200-$1,000 of stablecoins into ${p.name}'s basis product on ${first} and hold for at least 8 weeks; the position is delta-neutral by design, so your risk is the protocol and the exchanges behind it, not the market's direction. Cost: deposit gas plus the product's fee on yield.`,
        `Withdraw a small part (about 10%) once after the first month and re-deposit it a week later, so your history shows a full cycle; check the reported funding rate monthly, 10 minutes, since a negative funding month is when basis products lose money.`,
        cadence,
        exit,
      ];
    case 'Chain':
      return [
        `Bridge $50-$200 of ETH or stablecoins to ${p.name} from Ethereum using its canonical bridge and keep the funds on the chain; a bridge in is the first activity every new chain measures. Cost: ${feeNote('Ethereum')}, plus a few cents on the new chain.`,
        verify,
        `Use two or three of the chain's native protocols in your first week (a swap, a lending deposit, a small NFT mint if one is live), each with the same wallet, so the wallet reads as a resident, not a passer-by. About an hour in total, a few dollars in fees.`,
        `Keep a small balance and one recurring action (a weekly swap or claim) running for 8 weeks; chains reward wallets that were active across many weeks when they design a launch.`,
        exit,
      ];
    case 'Prediction Market':
      return [
        open,
        verify,
        `Trade small on ${p.name} on ${first}: $10-$50 a position across 3-4 different markets a week (sports, politics, crypto), and hold each to resolution at least once a month. Resolved volume, not open positions, is the history a prediction market can score. Cost: the stake itself plus ${gas}.`,
        `Provide liquidity on one busy market with $200-$500 resting on both sides for at least 2 weeks, re-quoting when the price moves; market makers are the users prediction venues can least afford to lose. Check the position twice a week, 5 minutes.`,
        cadence,
        exit,
      ];
    default:
      return [
        open,
        verify,
        `Use ${p.name}'s core product on ${first} with a small amount ($100-$500) once a week for 6-8 weeks; early, repeated, real use is the activity a launch snapshot can see. Cost per session: the product's own fee plus ${gas}.`,
        `Try a second feature of ${p.name} beyond the core one (a different market, vault, or tool it offers) at least twice, so your history is broader than a single repeated click. About 30 minutes in total.`,
        cadence,
        track,
        exit,
      ];
  }
}
