// The token radar's model: one sealed snapshot of the protocol universe in, one ranked board out.
//
// Nothing here reads a clock, a network adapter or a random source, and no protocol is named: the same
// function scores every row, so two runs on the same snapshot write the same bytes.
//
// 1. WHO IS WHO. A protocol records no token when DefiLlama gives it neither a CoinGecko id nor a
//    symbol. The snapshot's token-bearing protocols are set apart: their value is the market's, and
//    they are only the comparison set.
//
// 2. THE BOARD. A protocol that records no token is ranked unless it is a product of a token that
//    already trades: it fails the house's name-and-category rule (a bridge, a staking product, an
//    exchange, a versioned pool), or another protocol of its brand records a token. The house's
//    watchlist is the floor and is always ranked (scope "watchlist"). Beside it the board ranks the
//    protocols above that floor which the list leaves out (scope "offlist": DefiLlama records a
//    parent protocol for them) and the pre-token protocols below the floor (scope "early").
//    Everything else that records no token is set aside with its reason, where the dashboard lists it.
//
// 3. IMPLIED VALUE, the market cap a token would command if the protocol's record stayed as it is:
//
//    peers     = token-bearing protocols of the snapshot with a market cap above zero
//    group     = same category (at least MIN_CATEGORY_PEERS peers), else same sector (at least
//                MIN_SECTOR_PEERS), else every peer
//    multiple  = median of the group's market cap / TVL
//    growth    = 1 + (clamp(change_7d, -50, +50) / 100) * GROWTH_WEIGHT
//    maturity  = MATURITY_FLOOR + (min(age_days, MATURITY_SPAN_DAYS) / MATURITY_SPAN_DAYS) * MATURITY_RANGE
//                (age_days: days tracked with no token; unknown age counts as neither)
//    implied   = tvl_usd * multiple * growth * maturity
//    range     = the same product on the group's lower and upper quartile multiples
//
// 4. FARM PLAN. Five steps of real interaction, derived from the protocol's category (a playbook),
//    its chains (where, and an assumed fee per transaction) and its TVL (how much capital, how long).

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  min_category_peers: number;
  min_sector_peers: number;
  growth_cap_pct: number;
  growth_weight: number;
  maturity_floor: number;
  maturity_span_days: number;
  maturity_range: number;
}

export const MODEL: ModelConstants = {
  min_category_peers: 3,
  min_sector_peers: 3,
  growth_cap_pct: 50,
  growth_weight: 0.5,
  maturity_floor: 0.8,
  maturity_span_days: 1095,
  maturity_range: 0.4,
};

/** The model's version label, written beside every board. */
export const MODEL_VERSION = 'peer-median-1';

// ---------------------------------------------------------------- the snapshot

/** Why a file is not a snapshot this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !DAY_RE.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isFinite(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const seen = new Set<string>();
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || p.slug === '' || typeof p.name !== 'string' || p.name === '') {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug or a name`);
    }
    if (typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd) || p.tvl_usd < 0) {
      throw new SnapshotError(`snapshot.json's protocol ${i} (${p.slug}) has no TVL`);
    }
    if (seen.has(p.slug)) throw new SnapshotError(`snapshot.json lists ${p.slug} twice`);
    seen.add(p.slug);
    const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    const str = (x: unknown): string | null => (typeof x === 'string' ? x : null);
    return {
      slug: p.slug,
      name: p.name,
      category: str(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: str(p.listed_at),
      gecko_id: str(p.gecko_id),
      symbol: str(p.symbol),
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

// ---------------------------------------------------------------- who is who

/** Whether DefiLlama's record gives the protocol no token at all (no CoinGecko id, no symbol). */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** The protocol's brand: the first word of its name, lower-cased for matching. */
export function brandOf(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? name;
  return first.toLowerCase();
}

const DAY_MS = 86_400_000;

/** A YYYY-MM-DD date as a UTC millisecond timestamp, or null when it is not one. */
function utcDay(date: string): number | null {
  if (!DAY_RE.test(date)) return null;
  const t = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  return Number.isFinite(t) ? t : null;
}

/** Whole days from `listedAt` to `asOf`; null when the listing date is absent or unreadable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  const a = utcDay(asOf);
  const b = listedAt === null ? null : utcDay(listedAt);
  if (a === null || b === null) return null;
  return Math.max(0, Math.round((a - b) / DAY_MS));
}

/** The house's rule for the watchlist, as far as the ten fields let it be re-derived. */
const HOUSE_EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const VERSION_MARKER = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Why the house's name-and-category rule leaves a protocol out, or null when it keeps it. */
export function houseIssue(p: SnapshotProtocol): string | null {
  if (p.category !== null && HOUSE_EXCLUDED_CATEGORIES.has(p.category)) return `its category is ${p.category}`;
  if (VERSION_MARKER.test(p.name)) return 'its name ends in a version marker';
  if (PRODUCT_WORD.test(p.name)) return 'its name names a wrapped or staked product';
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return 'its name begins with an exchange';
  return null;
}

// ---------------------------------------------------------------- sectors and peers

/** A sector: a family of categories whose tokens are valued alike. */
export interface Sector {
  id: string;
  label: string;
}

const SECTORS: Sector[] = [
  { id: 'lending', label: 'Lending & credit' },
  { id: 'trading', label: 'Trading & markets' },
  { id: 'yield', label: 'Yield & management' },
  { id: 'staking', label: 'Staking & restaking' },
  { id: 'bridging', label: 'Bridging & wrappers' },
  { id: 'rwa', label: 'Real-world assets' },
  { id: 'stablecoins', label: 'Stablecoins' },
  { id: 'network', label: 'Networks & AI' },
  { id: 'apps', label: 'Apps & services' },
  { id: 'exchange', label: 'Exchanges' },
  { id: 'insurance', label: 'Insurance' },
  { id: 'other', label: 'Other' },
];

/** Every DefiLlama category to the sector it belongs to. A category missing here is "other". */
const CATEGORY_SECTOR: Record<string, string> = {
  Lending: 'lending',
  'Uncollateralized Lending': 'lending',
  CDP: 'lending',
  'CDP Manager': 'lending',
  'Collateral Markets': 'lending',
  'Collateral Management': 'lending',
  DOR: 'lending',
  Dexs: 'trading',
  Derivatives: 'trading',
  Options: 'trading',
  'Options Vault': 'trading',
  'Prediction Market': 'trading',
  'Interest Rate Derivatives': 'trading',
  Synthetics: 'trading',
  'OTC Marketplace': 'trading',
  'Basis Trading': 'trading',
  CeDeFi: 'trading',
  Yield: 'yield',
  'Yield Aggregator': 'yield',
  'Leveraged Farming': 'yield',
  Farm: 'yield',
  'Liquidity Manager': 'yield',
  'Onchain Capital Allocator': 'yield',
  'Risk Curators': 'yield',
  Indexes: 'yield',
  'Liquid Staking': 'staking',
  'Liquid Restaking': 'staking',
  Restaking: 'staking',
  'Restaked BTC': 'staking',
  'Anchor BTC': 'staking',
  'Decentralized BTC': 'staking',
  'Staking Pool': 'staking',
  'Governance Incentives': 'staking',
  Bridge: 'bridging',
  'Canonical Bridge': 'bridging',
  'Cross Chain Bridge': 'bridging',
  'Stablecoin Wrapper': 'bridging',
  RWA: 'rwa',
  'Algo-Stables': 'stablecoins',
  'Dual-Token Stablecoin': 'stablecoins',
  'Reserve Currency': 'stablecoins',
  'Stablecoin Issuer': 'stablecoins',
  Chain: 'network',
  'AI Agents': 'network',
  'Decentralized AI': 'network',
  Privacy: 'network',
  Payments: 'apps',
  'Crypto Card Issuer': 'apps',
  'NFT Marketplace': 'apps',
  Launchpad: 'apps',
  'Token Locker': 'apps',
  CEX: 'exchange',
  Insurance: 'insurance',
};

/** The sector a category belongs to; a category the table does not know, or none, is "other". */
export function sectorIdOf(category: string | null): string {
  return (category !== null && CATEGORY_SECTOR[category]) || 'other';
}

/** A sector's label. */
export function sectorLabel(id: string): string {
  return SECTORS.find((s) => s.id === id)?.label ?? id;
}

/** A token-bearing protocol with a market cap: one comparison for the multiples. */
export interface Peer {
  slug: string;
  name: string;
  category: string | null;
  sector: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
}

/** The peers a protocol is compared with, and their market cap / TVL multiples. */
export interface PeerGroup {
  /** Which fallback gave the group: the category itself, its sector, or every peer. */
  level: 'category' | 'sector' | 'all';
  group: string;
  peers: number;
  median: number;
  q1: number;
  q3: number;
}

/** The p-quantile (0 to 1) of values, interpolated between neighbours; 0 for no values. */
function quantile(values: number[], p: number): number {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return 0;
  const at = (n - 1) * p;
  const lo = Math.floor(at);
  const hi = Math.min(lo + 1, n - 1);
  return s[lo]! + (s[hi]! - s[lo]!) * (at - lo);
}

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** Every comparison group, by category and by sector, with the all-peers group. */
export interface PeerStats {
  byCategory: Map<string, PeerGroup>;
  bySector: Map<string, PeerGroup>;
  all: PeerGroup;
  sectors: PeerGroup[];
}

function groupOf(level: PeerGroup['level'], group: string, peers: Peer[]): PeerGroup {
  const m = peers.map((p) => p.multiple);
  return { level, group, peers: peers.length, median: round6(quantile(m, 0.5)), q1: round6(quantile(m, 0.25)), q3: round6(quantile(m, 0.75)) };
}

/** The comparison groups of a snapshot: its peers grouped by category and by sector. */
export function peerStats(peers: Peer[]): PeerStats {
  const byCat = new Map<string, Peer[]>();
  const bySec = new Map<string, Peer[]>();
  for (const p of peers) {
    const c = p.category ?? '';
    if (!byCat.has(c)) byCat.set(c, []);
    if (!bySec.has(p.sector)) bySec.set(p.sector, []);
    byCat.get(c)!.push(p);
    bySec.get(p.sector)!.push(p);
  }
  const byCategory = new Map<string, PeerGroup>();
  for (const [c, ps] of byCat) byCategory.set(c, groupOf('category', c, ps));
  const bySector = new Map<string, PeerGroup>();
  for (const [s, ps] of bySec) bySector.set(s, groupOf('sector', sectorLabel(s), ps));
  const sectors = [...bySector.keys()].sort().map((s) => bySector.get(s)!);
  return { byCategory, bySector, all: groupOf('all', 'every token-bearing peer', peers), sectors };
}

/** The group a category's protocols are compared with: the category, its sector, or every peer. */
export function groupFor(stats: PeerStats, category: string | null, model: ModelConstants = MODEL): PeerGroup {
  const c = category === null ? undefined : stats.byCategory.get(category);
  if (c !== undefined && c.peers >= model.min_category_peers) return c;
  const s = stats.bySector.get(sectorIdOf(category));
  if (s !== undefined && s.peers >= model.min_sector_peers) return s;
  return stats.all;
}

// ---------------------------------------------------------------- implied value

/** The two multipliers and the value they give one protocol. */
export interface Valuation {
  age_days: number | null;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  implied: number;
  low: number;
  high: number;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** The seven-day TVL change, cut to the model's band; an unreported change counts as none. */
export function growthPct(change7d: number | null, model: ModelConstants = MODEL): number {
  return clamp(change7d ?? 0, -model.growth_cap_pct, model.growth_cap_pct);
}

/** Growth multiplier: +1% of TVL in a week is +GROWTH_WEIGHT% of value, inside the band. */
export function growthMultiplier(change7d: number | null, model: ModelConstants = MODEL): number {
  return round6(1 + (growthPct(change7d, model) / 100) * model.growth_weight);
}

/** Maturity multiplier: a record of 0 days earns the floor, one of MATURITY_SPAN_DAYS or more the ceiling. */
export function maturityMultiplier(ageDays: number | null, model: ModelConstants = MODEL): number {
  if (ageDays === null) return 1;
  return round6(model.maturity_floor + (Math.min(Math.max(ageDays, 0), model.maturity_span_days) / model.maturity_span_days) * model.maturity_range);
}

/** What a token would be worth: TVL times the group's median multiple, times growth, times maturity. */
export function impliedValue(p: SnapshotProtocol, group: PeerGroup, asOf: string, model: ModelConstants = MODEL): Valuation {
  const age = ageDays(asOf, p.listed_at);
  const growth = growthMultiplier(p.change_7d, model);
  const maturity = maturityMultiplier(age, model);
  return {
    age_days: age,
    growth_pct: growthPct(p.change_7d, model),
    growth_multiplier: growth,
    maturity_multiplier: maturity,
    implied: Math.max(1, Math.round(p.tvl_usd * group.median * growth * maturity)),
    low: Math.max(1, Math.round(p.tvl_usd * group.q1 * growth * maturity)),
    high: Math.max(1, Math.round(p.tvl_usd * group.q3 * growth * maturity)),
  };
}

// ---------------------------------------------------------------- farm plans

/** One step of a farm plan: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A protocol's farm plan and what it takes in all. */
export interface FarmPlan {
  capital_usd: number;
  fee_usd: number;
  weeks: number;
  steps: FarmStep[];
}

/** The assumed fee of one transaction, by chain. The snapshot carries no fee data: these are
 *  outside estimates for budgeting, the default covering the EVM chains other than Ethereum. */
const FEE_PER_TX: Record<string, number> = { Ethereum: 3, Bitcoin: 0.5, Tron: 1, Solana: 0.02 };
const DEFAULT_FEE = 0.1;

/** Dollars to commit to one farm, by the protocol's size. */
function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 1_000;
  if (tvlUsd >= 250_000_000) return 500;
  if (tvlUsd >= 100_000_000) return 250;
  if (tvlUsd >= 50_000_000) return 150;
  return 100;
}

/** How long the farm runs, by the protocol's size: a larger program takes longer to finish. */
function weeksFor(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 16;
  if (tvlUsd >= 250_000_000) return 14;
  if (tvlUsd >= 100_000_000) return 12;
  if (tvlUsd >= 50_000_000) return 10;
  return 8;
}

/** A whole-dollar amount with thousands separators. */
export function dollars(n: number): string {
  const s = String(Math.round(n));
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ',';
    out += s[i];
  }
  return `$${out}`;
}

/** An assumed fee: cents when it is under a dollar, whole dollars after. */
function feeText(n: number): string {
  return n < 1 ? `$${n.toFixed(2)}` : dollars(n);
}

/** What the plan's sentences know about the protocol. */
interface PlanContext {
  name: string;
  chain: string;
  where: string;
  capital: string;
  small: string;
  stable: string;
  weeks: number;
}

interface Playbook {
  core: (c: PlanContext) => string;
  depth: (c: PlanContext) => string;
}

/** Each sector of product, and the two interactions that make a wallet a user of it. */
const PLAYBOOKS: Record<string, Playbook> = {
  lending: {
    core: (c) => `Supply ${c.capital} of ${c.stable} to ${c.name}'s lending pool on ${c.chain} and leave it deposited`,
    depth: () => 'Borrow about a fifth of the deposit against it, then repay the loan within the month, so both sides of the market see the wallet',
  },
  vault: {
    core: (c) => `Deposit ${c.capital} of ${c.stable} into a ${c.name} vault on ${c.chain} and keep the shares`,
    depth: () => 'Place a second, smaller deposit into a different vault or strategy two weeks later',
  },
  cdp: {
    core: (c) => `Deposit ${c.capital} of collateral into ${c.name} on ${c.chain} and mint a small amount of its debt token`,
    depth: () => 'Put the minted token through one swap or liquidity deposit, then buy it back and repay the vault',
  },
  stablecoin: {
    core: (c) => `Mint ${c.capital} of ${c.name}'s asset on ${c.chain}, or buy it where minting needs permission`,
    depth: () => 'Use the asset in one swap, then redeem it for what backs it, so both mint and redeem are on record',
  },
  dex: {
    core: (c) => `Swap ${c.small} for a second asset on ${c.name} on ${c.chain}, then swap back`,
    depth: (c) => `Provide ${c.capital} of liquidity to its deepest pool, keep the position a few weeks, then remove it`,
  },
  markets: {
    core: (c) => `Deposit ${c.small} of ${c.stable} as margin on ${c.name} on ${c.chain}`,
    depth: () => 'Open and close one small position with that margin: a perpetual, an option or a market bet',
  },
  basis: {
    core: (c) => `Deposit ${c.capital} of ${c.stable} into a ${c.name} basis or delta-neutral vault on ${c.chain}`,
    depth: () => 'Hold it through one full settlement period and claim any rewards the vault pays',
  },
  stake: {
    core: (c) => `Stake or lock ${c.capital} of the asset ${c.name} accepts on ${c.chain} and keep the receipt`,
    depth: () => 'Leave it locked through two reward windows and claim the rewards once',
  },
  rwa: {
    core: (c) => `Finish ${c.name}'s onboarding if it asks for identity verification, then buy or mint ${c.capital} of its tokenised asset on ${c.chain}`,
    depth: () => 'Hold it across one coupon, redemption or distribution date and claim what it pays',
  },
  cover: {
    core: (c) => `Buy ${c.small} of cover from ${c.name} on ${c.chain} for one risk that is understood`,
    depth: () => 'Let the policy run to its expiry, then buy a second, smaller policy',
  },
  payments: {
    core: (c) => `Load ${c.capital} into ${c.name} and make one payment on ${c.chain}`,
    depth: () => 'Send small transfers to a second address under your control each week',
  },
  chain: {
    core: (c) => `Use ${c.name}'s core module on ${c.chain}: swap into, or mint, the asset it issues with ${c.capital}`,
    depth: () => 'Move that asset to a second address and back once a month, so it circulates',
  },
  privacy: {
    core: (c) => `Shield ${c.small} through ${c.name} on ${c.chain}`,
    depth: () => 'Unshield it to a fresh address a week later, then run the cycle once more',
  },
  marketplace: {
    core: (c) => `Buy one small item or listing on ${c.name} with about ${c.small}`,
    depth: () => 'List and sell one item of your own, so both sides of the market see the wallet',
  },
  launchpad: {
    core: (c) => `Commit ${c.small} to one sale on ${c.name} on ${c.chain}`,
    depth: () => 'Claim what was bought and hold it through its unlock date',
  },
  locker: {
    core: (c) => `Lock a small position through ${c.name} on ${c.chain}`,
    depth: () => 'Extend the lock once, before it expires',
  },
  bridge: {
    core: (c) => `Move ${c.small} across chains through ${c.name}`,
    depth: () => 'Move a second asset back the other way',
  },
  default: {
    core: (c) => `Deposit ${c.capital} of ${c.stable} into ${c.name} on ${c.chain} and keep the position open`,
    depth: () => 'Make a second, smaller deposit into another of its products two weeks later',
  },
};

/** The playbook a category is farmed with. */
const CATEGORY_PLAYBOOK: Record<string, string> = {
  Lending: 'lending',
  'Uncollateralized Lending': 'lending',
  DOR: 'lending',
  Yield: 'vault',
  'Yield Aggregator': 'vault',
  'Leveraged Farming': 'vault',
  Farm: 'vault',
  'Liquidity Manager': 'vault',
  'Onchain Capital Allocator': 'vault',
  'Risk Curators': 'vault',
  Indexes: 'vault',
  CDP: 'cdp',
  'CDP Manager': 'cdp',
  'Collateral Markets': 'cdp',
  'Collateral Management': 'cdp',
  'Algo-Stables': 'stablecoin',
  'Dual-Token Stablecoin': 'stablecoin',
  'Reserve Currency': 'stablecoin',
  'Stablecoin Issuer': 'stablecoin',
  'Stablecoin Wrapper': 'stablecoin',
  Dexs: 'dex',
  Derivatives: 'markets',
  Options: 'markets',
  'Options Vault': 'markets',
  'Prediction Market': 'markets',
  'Interest Rate Derivatives': 'markets',
  Synthetics: 'markets',
  'Basis Trading': 'basis',
  CeDeFi: 'basis',
  'Staking Pool': 'stake',
  Restaking: 'stake',
  'Anchor BTC': 'stake',
  'Decentralized BTC': 'stake',
  'Governance Incentives': 'stake',
  RWA: 'rwa',
  Insurance: 'cover',
  Payments: 'payments',
  'Crypto Card Issuer': 'payments',
  Chain: 'chain',
  Privacy: 'privacy',
  'NFT Marketplace': 'marketplace',
  'OTC Marketplace': 'marketplace',
  Launchpad: 'launchpad',
  'Token Locker': 'locker',
  Bridge: 'bridge',
  'Canonical Bridge': 'bridge',
  'Cross Chain Bridge': 'bridge',
};

/**
 * A protocol's farm plan: five steps of real interaction, each with its cost and its time. It follows
 * from the protocol's own record (category, chains, TVL), never from a hand-written list of names.
 */
export function farmPlan(p: SnapshotProtocol): FarmPlan {
  const chain = p.chains[0] ?? 'its chain';
  const where = p.chains.length > 2 ? `${chain} and ${p.chains.length - 1} more chains` : p.chains.length === 2 ? `${chain} and ${p.chains[1]}` : chain;
  const capital = capitalFor(p.tvl_usd);
  const weeks = weeksFor(p.tvl_usd);
  const fee = FEE_PER_TX[chain] ?? DEFAULT_FEE;
  const c: PlanContext = {
    name: p.name,
    chain,
    where,
    capital: dollars(capital),
    small: dollars(Math.max(20, Math.round(capital / 5))),
    stable: chain === 'Tron' ? 'USDT' : 'USDC',
    weeks,
  };
  const book = PLAYBOOKS[CATEGORY_PLAYBOOK[p.category ?? ''] ?? 'default'] ?? PLAYBOOKS.default!;
  const two = feeText(2 * fee);
  return {
    capital_usd: capital,
    fee_usd: Math.round((weeks + 8) * fee * 100) / 100,
    weeks,
    steps: [
      {
        text: `Open a wallet used for nothing but this farm and fund it on ${chain} with ${c.capital} and a gas reserve`,
        cost: `a gas reserve of about ${two}`,
        time: '15 minutes to set up',
      },
      {
        text: `${book.core(c)}.`,
        cost: `${c.capital} committed, returned on exit, plus about ${two} in gas`,
        time: 'about 15 minutes',
      },
      {
        text: `${book.depth(c)}.`,
        cost: `about ${two} in gas`,
        time: 'about 15 minutes',
      },
      {
        text: `Keep the position open for ${weeks} weeks and repeat the core action once a month, so the wallet is active in several monthly snapshots rather than once`,
        cost: `about ${feeText(weeks * fee)} in gas over ${weeks} weeks; the ${c.capital} stays committed`,
        time: `${weeks} weeks, about 15 minutes a week`,
      },
      {
        text: `Log every transaction and the wallet, watch ${p.name}'s own channels for a token announcement or a snapshot date, and withdraw when the ${weeks} weeks are up`,
        cost: `about ${two} in gas to withdraw`,
        time: 'about 15 minutes',
      },
    ],
  };
}

/** A step as one string for board.json: its action, then its cost and time. */
export function stepText(step: FarmStep): string {
  return `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
}

// ---------------------------------------------------------------- the board

/** One row of board.json and of the dashboard's board. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  brand: string;
  category: string | null;
  sector: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  token_status: 'none recorded';
  /** "watchlist": on the house's list. "offlist": above its floor yet not on it. "early": below the floor. */
  scope: 'watchlist' | 'offlist' | 'early';
  /** A token-bearing protocol of the same brand in this snapshot, when the watchlist keeps one anyway. */
  brand_token: string | null;
  multiple: PeerGroup;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  farm: FarmPlan;
  farm_steps: string[];
}

/** A token-bearing protocol: its token trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  /** The token's ticker, as DefiLlama records it. */
  symbol: string | null;
  category: string | null;
  sector: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  /** Market cap / TVL; null without a market cap. */
  multiple: number | null;
}

/** Why a protocol that records no token is not on the board. */
export type AsideReason = 'house_rule' | 'brand_token';

/** A protocol set aside from the board, with the reason. */
export interface AsideRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  reason: AsideReason;
  detail: string;
}

/** One category's comparison group, as the method view tabulates it. */
export interface CategoryStat {
  category: string;
  sector: string;
  sector_label: string;
  peers: number;
  level: PeerGroup['level'];
  group: string;
  group_peers: number;
  median: number;
  q1: number;
  q3: number;
}

/** Everything the dashboard shows, all of it from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: ModelConstants;
  counts: {
    protocols: number;
    token_trading: number;
    priced_peers: number;
    no_token: number;
    board: number;
    watchlist: number;
    offlist: number;
    early: number;
    aside: number;
    aside_house_rule: number;
    aside_brand_token: number;
  };
  sectors: PeerGroup[];
  /** Every peer in one group: the median the page quotes for the market as a whole. */
  peers_all: PeerGroup;
  categories: CategoryStat[];
  rows: BoardRow[];
  live: LiveRow[];
  aside: AsideRow[];
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The board and everything the dashboard shows: every protocol that records no token and is no
 * product of one that trades, ranked by implied value, with its scope (the house's watchlist, the
 * protocols above that floor which the list leaves out, or the early ones below it); the
 * token-bearing protocols set apart as the comparison set; and the protocols set aside with their
 * reasons.
 */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const watch = new Set(snapshot.watchlist);
  const peers: Peer[] = snapshot.protocols
    .filter((p) => !recordsNoToken(p) && p.mcap_usd !== null && p.mcap_usd > 0)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      sector: sectorIdOf(p.category),
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      multiple: round6(p.mcap_usd! / p.tvl_usd),
    }))
    .sort((a, b) => byCodeUnit(a.slug, b.slug));
  const stats = peerStats(peers);

  // A brand that already has a token: the first word of a token-bearing protocol's name.
  const tokenBrands = new Map<string, string>();
  for (const p of snapshot.protocols) {
    if (recordsNoToken(p)) continue;
    const b = brandOf(p.name);
    if (!tokenBrands.has(b)) tokenBrands.set(b, p.name);
  }

  const ranked: { p: SnapshotProtocol; brandToken: string | null }[] = [];
  const aside: AsideRow[] = [];
  for (const p of snapshot.protocols) {
    if (!recordsNoToken(p)) continue;
    if (watch.has(p.slug)) {
      ranked.push({ p, brandToken: tokenBrands.get(brandOf(p.name)) ?? null }); // the house's floor: always on the board
      continue;
    }
    const issue = houseIssue(p);
    if (issue !== null) {
      aside.push({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, reason: 'house_rule', detail: issue });
      continue;
    }
    const tokenOwner = tokenBrands.get(brandOf(p.name));
    if (tokenOwner !== undefined) {
      aside.push({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, reason: 'brand_token', detail: `its brand already has a token: ${tokenOwner} records one in this snapshot` });
      continue;
    }
    // Above the floor yet not on the list, or below the floor: ranked on its own record either way.
    ranked.push({ p, brandToken: null });
  }

  const scored = ranked
    .map((r) => {
      const group = groupFor(stats, r.p.category, model);
      return { ...r, group, v: impliedValue(r.p, group, snapshot.as_of, model) };
    })
    .sort((a, b) => b.v.implied - a.v.implied || byCodeUnit(a.p.slug, b.p.slug));
  const board: BoardRow[] = scored.map((s, i) => {
    const farm = farmPlan(s.p);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      brand: s.p.name.trim().split(/\s+/)[0] ?? s.p.name,
      category: s.p.category,
      sector: sectorLabel(sectorIdOf(s.p.category)),
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      listed_at: s.p.listed_at,
      age_days: s.v.age_days,
      token_status: 'none recorded',
      scope: watch.has(s.p.slug) ? 'watchlist' : s.p.tvl_usd >= snapshot.floor_usd ? 'offlist' : 'early',
      brand_token: s.brandToken,
      multiple: s.group,
      growth_pct: s.v.growth_pct,
      growth_multiplier: s.v.growth_multiplier,
      maturity_multiplier: s.v.maturity_multiplier,
      implied_value_usd: s.v.implied,
      implied_low_usd: s.v.low,
      implied_high_usd: s.v.high,
      farm,
      farm_steps: farm.steps.map(stepText),
    };
  });

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !recordsNoToken(p))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      sector: sectorLabel(sectorIdOf(p.category)),
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd !== null && p.mcap_usd > 0 ? p.mcap_usd : null,
      multiple: p.mcap_usd !== null && p.mcap_usd > 0 ? round6(p.mcap_usd / p.tvl_usd) : null,
    }))
    .sort((a, b) => (b.mcap_usd ?? -1) - (a.mcap_usd ?? -1) || byCodeUnit(a.slug, b.slug));

  const boardCategories = [...new Set(board.map((r) => r.category ?? ''))].sort(byCodeUnit);
  const categories: CategoryStat[] = boardCategories.map((c) => {
    const g = groupFor(stats, c === '' ? null : c, model);
    return {
      category: c,
      sector: sectorIdOf(c === '' ? null : c),
      sector_label: sectorLabel(sectorIdOf(c === '' ? null : c)),
      peers: stats.byCategory.get(c)?.peers ?? 0,
      level: g.level,
      group: g.group,
      group_peers: g.peers,
      median: g.median,
      q1: g.q1,
      q3: g.q3,
    };
  });

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model,
    counts: {
      protocols: snapshot.protocols.length,
      token_trading: live.length,
      priced_peers: peers.length,
      no_token: board.length + aside.length,
      board: board.length,
      watchlist: board.filter((r) => r.scope === 'watchlist').length,
      offlist: board.filter((r) => r.scope === 'offlist').length,
      early: board.filter((r) => r.scope === 'early').length,
      aside: aside.length,
      aside_house_rule: aside.filter((r) => r.reason === 'house_rule').length,
      aside_brand_token: aside.filter((r) => r.reason === 'brand_token').length,
    },
    sectors: stats.sectors,
    peers_all: stats.all,
    categories,
    rows: board,
    live,
    aside,
  };
  return { board, radar };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot, minRows = 100, maxRows = 4000): string | null {
  if (board.length < minRows || board.length > maxRows) return `the board holds ${board.length} rows, and the gate takes ${minRows} to ${maxRows}`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of board) {
    if (!known.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
    if (seen.has(r.slug)) return `${r.slug} is on the board twice`;
    seen.add(r.slug);
    if (r.slug.length > 128 || /\s/.test(r.slug)) return `${r.slug} is not a slug the gate takes`;
    if (typeof r.name !== 'string' || r.name === '') return `${r.slug} has no name`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
  }
  const missing = snapshot.watchlist.filter((s) => !seen.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return `rank ${i + 1} is ${board[i]!.rank}`;
    if (i > 0 && board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  }
  if (board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row shares one implied value';
  return null;
}

/** The dashboard's data as one classic script: no fetch, no module, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
