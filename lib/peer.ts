// Provenance: this file is the peer-multiple model of this entrant's first token-radar-01 entry
// ("peer-multiple-1", repository token-launch-radar), carried into the ensemble entry unchanged
// except for this header. The ensemble layer (lib/ensemble.ts) imports it as a black box.
//
// The radar's model: one sealed DefiLlama snapshot in, one ranked board out.
//
// The board ranks every protocol that records no token yet and is not a wrapped, staked,
// bridged or exchange-run product of one that trades. The snapshot's watchlist (TVL at or
// above the floor, the house's own rule) is the floor of the board, never its ceiling:
// the same genuineness rule is applied below the floor, where the early protocols are.
//
// Implied value is priced off the snapshot's own market, never off a list of names:
//
//   peers      = the snapshot's tokenised protocols in the same category; each has a
//                market value the market itself set, mcap_usd / tvl_usd.
//   multiple   = that category's median mcap/TVL, shrunk toward the all-market median
//                when the category has few tokenised peers (weight n / (n + 2)).
//   base       = tvl_usd x multiple
//   momentum   = 1 + 0.30 x tanh(change_7d / 30): a week of growth lifts the price a
//                little, a week of decline cuts it, and no single week can dominate.
//   seasoning  = 0.85 + 0.30 x min(age_days, 1460) / 1460: a protocol that has run for
//                years with no token has a product the market already uses; a protocol
//                listed last month has mostly a promise. Unknown age scores 1.00.
//   implied    = max(1, round(base x momentum x seasoning))
//
// Every row carries its own arithmetic (the multiple, the peer count behind it and both
// factors), so a reader can disagree with a number and see exactly where it came from.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** Categories that are products of a token that already trades, or an exchange itself. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Names that begin with an exchange's name are that exchange's own product. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Records no token on DefiLlama: say "records no token", never "has none". */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** A wrapped, staked or versioned product of something else, or an exchange's own shelf. */
export function isProductOfAnother(p: SnapshotProtocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return true;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return true;
  if (/\s(V2|v2|V3|v3|2\.0|3\.0)$/.test(p.name)) return true;
  return EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x));
}

/** The radar's universe: records no token and is not a product of one that trades. */
export function isGenuinePreToken(p: SnapshotProtocol): boolean {
  return recordsNoToken(p) && !isProductOfAnother(p);
}

/** Whole days from listed_at to the snapshot's as_of; null when either is unusable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** One category's peer evidence: how the market prices a dollar of its TVL. */
export interface PeerStat {
  category: string;
  peers: number;
  raw_median: number;
  multiple: number;
  source: 'category' | 'global';
}

/** Peer multiples for every category, derived from the snapshot's tokenised protocols. */
export function peerMultiples(snapshot: Snapshot): { byCategory: Map<string, PeerStat>; globalMedian: number; globalPeers: number } {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (recordsNoToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    all.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = ratios.get(key) ?? [];
    list.push(ratio);
    ratios.set(key, list);
  }
  const globalMedian = all.length > 0 ? median(all) : 0.2;
  const byCategory = new Map<string, PeerStat>();
  for (const [category, list] of ratios) {
    const raw = median(list);
    if (list.length >= 3) {
      const w = list.length / (list.length + 2);
      byCategory.set(category, { category, peers: list.length, raw_median: raw, multiple: raw * w + globalMedian * (1 - w), source: 'category' });
    } else {
      byCategory.set(category, { category, peers: list.length, raw_median: raw, multiple: globalMedian, source: 'global' });
    }
  }
  return { byCategory, globalMedian, globalPeers: all.length };
}

/** The model's fixed weights: stated on the dashboard, the same for every protocol. */
export const MODEL = {
  momentum_weight: 0.3,
  momentum_scale: 30,
  seasoning_floor: 0.85,
  seasoning_range: 0.3,
  seasoning_days: 1460,
  version: 'peer-multiple-1',
};

/** The full arithmetic of one protocol's implied value. */
export interface Valuation {
  implied_value_usd: number;
  peer_multiple: number;
  peers: number;
  multiple_source: 'category' | 'global';
  momentum: number;
  seasoning: number;
  age_days: number | null;
}

/** Price one pre-token protocol off the snapshot's own market. */
export function valueProtocol(p: SnapshotProtocol, asOf: string, peers: ReturnType<typeof peerMultiples>): Valuation {
  const stat = peers.byCategory.get(p.category ?? 'Uncategorised');
  const multiple = stat?.multiple ?? peers.globalMedian;
  const age = ageDays(asOf, p.listed_at);
  const growth = p.change_7d === null ? 0 : Math.max(-80, Math.min(200, p.change_7d));
  const momentum = 1 + MODEL.momentum_weight * Math.tanh(growth / MODEL.momentum_scale);
  const seasoning = age === null ? 1 : MODEL.seasoning_floor + (Math.min(age, MODEL.seasoning_days) / MODEL.seasoning_days) * MODEL.seasoning_range;
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentum * seasoning));
  return {
    implied_value_usd: implied,
    peer_multiple: multiple,
    peers: stat?.peers ?? 0,
    multiple_source: stat?.source ?? 'global',
    momentum,
    seasoning,
    age_days: age,
  };
}

/** One row of board.json, with the arithmetic that priced it. */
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

/** A tokenised protocol, kept apart: the market's own value, never the model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard renders. */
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

/** Parse and lightly validate the sealed snapshot. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('the snapshot is not JSON');
  }
  const doc = raw as Partial<Snapshot>;
  if (typeof doc.as_of !== 'string' || !Array.isArray(doc.protocols) || !Array.isArray(doc.watchlist)) {
    throw new SnapshotError('the snapshot lacks as_of, protocols or watchlist');
  }
  return doc as Snapshot;
}

/** Build the ranked board and the dashboard's data from one snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const peers = peerMultiples(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const board: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (!isGenuinePreToken(p)) continue;
    const v = valueProtocol(p, snapshot.as_of, peers);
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
      watchlist: watchlist.has(p.slug),
      implied_value_usd: v.implied_value_usd,
      peer_multiple: v.peer_multiple,
      peers: v.peers,
      multiple_source: v.multiple_source,
      momentum: v.momentum,
      seasoning: v.seasoning,
      farm_steps: farmSteps(p),
    });
  }
  board.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug));
  board.forEach((row, i) => {
    row.rank = i + 1;
  });
  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !recordsNoToken(p) && p.mcap_usd !== null)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, 30)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
  const categories = [...peers.byCategory.values()].sort((a, b) => b.peers - a.peers);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL.version,
    universe_size: board.length,
    watchlist_size: snapshot.watchlist.length,
    live_size: live.length,
    global_multiple: peers.globalMedian,
    global_peers: peers.globalPeers,
    categories,
    rows: board,
    live,
  };
  return { board, radar };
}

/** The dashboard's data as a script the static page loads with no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR_DATA = ${JSON.stringify(radar)};\n`;
}

/** The first reason the gate would refuse this board, or null when it passes. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const [i, row] of board.entries()) {
    if (!slugs.has(row.slug)) return `row ${i + 1}: slug ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `row ${i + 1}: slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i + 1}: rank is ${row.rank}, not ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `row ${i + 1}: implied value is not a positive whole number`;
    if (i > 0 && row.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1}: implied value rises as rank ascends`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${i + 1}: ${row.farm_steps.length} farm steps, outside 3..12`;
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

/** Compact dollars for farm plans: $1.2M, $340K, $950. */
export function money(usd: number): string {
  if (usd >= 1e9) return `$${(usd / 1e9).toFixed(2)}B`;
  if (usd >= 1e6) return `$${(usd / 1e6).toFixed(1)}M`;
  if (usd >= 1e3) return `$${Math.round(usd / 1e3)}K`;
  return `$${usd}`;
}

/** The chain a plan starts on, and how many more the protocol runs on. */
function chainPhrase(p: SnapshotProtocol): { first: string; more: string } {
  const first = p.chains[0] ?? 'its main chain';
  const rest = p.chains.length - 1;
  return { first, more: rest > 0 ? ` (it also runs on ${rest} more chain${rest === 1 ? '' : 's'})` : '' };
}

/** Gas and bridge costs differ by chain family; name the honest range for the plan's chain. */
function gasPhrase(chain: string): string {
  if (/ethereum/i.test(chain)) return 'budget $5-$40 a transaction in gas on Ethereum mainnet, less in quiet hours';
  if (/solana/i.test(chain)) return 'gas on Solana is under a cent a transaction, so cost is the capital, not the fees';
  if (/bitcoin/i.test(chain)) return 'budget $1-$10 a transaction in Bitcoin fees and one confirmation wait of about 10 minutes';
  return `gas on ${chain} is typically a few cents to $2 a transaction`;
}

/**
 * A concrete farm plan for one protocol: what to do, in what order, what it costs and how
 * long it takes. The steps are written per category and filled with this protocol's own
 * chains and size. No step promises a token or an airdrop: the protocol records none, and
 * the plan is how to be a real, early user if one is ever issued.
 */
export function farmSteps(p: SnapshotProtocol): string[] {
  const { first, more } = chainPhrase(p);
  const gas = gasPhrase(first);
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
        `Bridge $50-$200 of ETH or stablecoins to ${p.name} from Ethereum using its canonical bridge and keep the funds on the chain; a bridge in is the first activity every new chain measures. Cost: ${gasPhrase('Ethereum')}, plus a few cents on the new chain.`,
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
