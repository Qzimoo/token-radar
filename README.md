[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Qzimoo/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Qzimoo/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Token Radar

A token launch radar built for make.fun's **token-radar-01** bounty: every protocol that records no
token, ranked by the market cap a token would command, with a farm plan for each.

`main.ts` reads one sealed DefiLlama snapshot and writes a board of 192 protocols and an offline
dashboard. No protocol is named in the code: the same functions score every row, and two runs on one
snapshot write the same bytes.

![The launch board](screenshots/1-launch-board.png)

## The board

The snapshot holds 758 protocols with at least $5M of TVL, as DefiLlama recorded them on 2026-11-14.

| | Count | |
| --- | --- | --- |
| Tokens trading | 416 | record a token; the 128 with a market cap are the priced peers every multiple comes from |
| Watchlist | 40 | the house's floor: $50M or more, no token on record, not a wrapped, staked or bridged product |
| Off list | 19 | above that floor and on no exclusion the snapshot can show, yet not on the house's list: DefiLlama records a parent protocol for each |
| Early | 133 | below the floor, no token on record, passes the house's name-and-category rule, and no other protocol of its brand records a token |
| Set aside | 150 | 144 by the house's rule (bridges, staking products, exchanges, versioned pools), 6 whose brand's token already trades |

Every protocol that records no token is either ranked or listed with its reason: 192 + 150 = 342.
The board ranks by implied value, from Steakhouse Financial at $459.8M to $201,606 at rank 192.

## Implied value

What a token would be worth if the protocol's record stayed as it is:

```text
peers     = the 128 token-bearing protocols with a market cap above zero
group     = same category (3 or more peers), else same sector (3 or more), else every peer
multiple  = median of the group's market cap ÷ TVL
growth    = 1 + (clamp(change_7d, -50%, +50%) ÷ 100) × 0.5
maturity  = 0.80 + (min(age_days, 1095) ÷ 1095) × 0.40
implied   = TVL × multiple × growth × maturity          (whole US dollars)
range     = the same product on the group's 25th and 75th percentile multiples
```

- **The peer multiple.** A token's value has been observed only for protocols that issued one, so a
  protocol with none is valued the way the market values its peers: per dollar locked. The median
  shrugs off the outliers on either side, and the fallback chain keeps every category comparable
  where few of its members have tokens.
- **Growth.** The snapshot carries no user count and no transaction count. Its one activity signal
  is the seven-day change in TVL, so that moves the value by half a per cent per per cent, and no
  further than ±25%.
- **Maturity.** A protocol that has held its TVL for years with no token has a longer record than
  one listed a month ago: the multiplier rises from 0.80 on its first day to 1.20 after three years.
  An unknown listing date counts as 1.00.
- **The range** is the middle half of the group, not a confidence interval.

The snapshot records market caps alone, so market cap ÷ TVL is the multiple, not fully diluted
value ÷ TVL. No chain adjustment is applied: it was tested, and multiples by chain, adjusted for
category, are noise at this sample size (Ethereum 1.00×, Solana 0.80×, Fantom 2.25× on 15 peers).
An implied value is a claim about a market cap, not a prediction that a token is issued, and
DefiLlama's record is not proof: a protocol here records no token, which is not the same as having
none.

## Farm plans

Each row carries five steps of real interaction, derived from the protocol's own record and never
from a list of names:

- **What to do** comes from the category: each maps to a playbook with two interactions (for a
  lending market, supply then borrow; for a DEX, swap then add liquidity; for a vault, deposit then
  deposit again elsewhere).
- **Where** is the first chain DefiLlama names for the protocol.
- **How much** scales with TVL: $100 below $50M, $150 to $250 up to $250M, $500 up to $1B, $1,000
  above.
- **How long** scales with it too: 8 weeks below $50M, rising to 16 above $1B.
- **Fees** are assumed per transaction by chain, since the snapshot has none: $3 on Ethereum, $1 on
  Tron, $0.50 on Bitcoin, $0.02 on Solana and $0.10 everywhere else.

The capital comes back on exit; only the fees are spent. Nothing here promises an airdrop.

## The dashboard

Open `out/dashboard/index.html` after a run. The page is plain HTML, CSS and JavaScript with no
framework and no network request: every byte it shows is in the `data.js` the run writes beside it.

- **Launch board**: sortable by any column, filterable by text, category, chain, scope (watchlist,
  off list, early) and size, with one-row-per-brand. Each row shows TVL, seven-day change, time
  without a token, the peer multiple and where it comes from, the implied value with its range, and
  the farm plan's cost.
- **A protocol's detail view**: how the value is built line by line, where the multiple sits among
  its comparison peers, the five-step farm plan with each step's cost and time, and the record.
- **Tokens trading**: the comparison set with real market caps, never ranked.
- **Set aside**: every protocol left off the board, with the rule that set it aside.
- **Method**: all of the above, with the comparison groups tabulated.

The page recomputes every row with the model's own arithmetic and shows that each equals the value
`board.json` carries (192 of 192).

## Run it

Node 22.18 or later (TypeScript runs as it is), standard library only, nothing to install. The
sealed snapshot is `input/snapshot.json` in the competition's kit.

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/token-radar-01-kit/input/snapshot.json
```

In the grader's sandbox, with no arguments, the program reads `$MAKEFUN_INPUT_DIR/snapshot.json`
(`/input`) and writes `$MAKEFUN_OUTPUT_DIR` (`/output`). It exits non-zero, naming why, if the board
it wrote would fail the gate or the dashboard names a network address.

The output directory holds:

| File | What it is |
| --- | --- |
| `board.json` | the ranked board: 192 rows, each with its implied value, range and farm plan |
| `data.js` | the same board and its comparison sets, as one classic script the page reads |
| `dashboard/` | a copy of this repository's `index.html`, `app.css` and `app.js` |
| `screenshots/` | a copy of the three screenshots |
| `dossier.json` | the summary the judge reads, written by `buildDossier` from the vendored library |

The program opens no socket, reads no clock and rolls no dice: the ages are counted from the
snapshot's own `as_of` date, every sort has a total order, and two runs write the same bytes.

## Layout

- `main.ts`: the entrypoint.
- `lib/model.ts`: who is ranked, the implied value, the farm plans, and the gate's own checks.
- `dashboard/`: the page.
- `screenshots/`: the board, a protocol's detail view and a filtered view, each 1440×900.
- `vendor/makefun-board.ts`: make.fun's dashboard-dossier library, copied unchanged from the
  token-radar-01 kit.
- `.makefun/owner.json`: the entry's ownership record.

## License

MIT: see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=3cyb6x6w&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
