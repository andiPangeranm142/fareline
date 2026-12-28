# Multi-gate offline race, measured

FareLine does not prevent two disconnected gates from both accepting valid
slips. A slip is bound to one gate, so the race is separate signed slips
for separate gates before any gate syncs or settles. This document measures
that race instead of describing it in the abstract, across gate counts,
fares, settlement orders and sync behaviour.

Rerun it:

```sh
cd app && node scripts/multi-gate-race.mjs
```

The script prints JSON only. It signs real ed25519 slips from a fixed test
key at a fixed clock, so reruns are byte-identical. Each gate verifies with
only its own synced pass registry, fare table, queue and seen nullifiers,
the same offline check the app runs. Settlement is then applied slip by
slip in the scenario order against min(locked, total cap), the ceiling the
vault enforces. The script makes no network call and no new on-chain
transaction, and it fails if the measured totals differ from the scenario
engine in `app/src/risk.js`, so the numbers below are both signed-slip
measurements and engine results. Accepted, collectible and uncollectible
are reported separately in every scenario, per gate and in total.

Two invariants hold in all 13 scenarios, and the script asserts them:

- payout <= min(locked, total cap)
- collectible + uncollectible = accepted

Across the catalogue, 263 slips are attempted, 243 are accepted offline
and 20 are rejected locally. A replay of an accepted slip at the same gate
is rejected at all 67 gate instances checked. Ten scenarios end with
uncollectible value and three are fully collectible. The operator loss is
bounded by accepted value minus min(locked, total cap). It is not zero,
and FareLine does not claim zero.

## Baseline

Pass: locked 5 USDC, total cap 5 USDC, fare 0.50 USDC. Five offline gates,
four slips accepted at each gate, gates settle in order.

| Result | Value |
|---|---:|
| Slips signed | 20 |
| Slips accepted offline | 20 |
| Local replay at the same gate | Rejected at every gate |
| Accepted value | 10.00 USDC |
| Collectible on chain | 5.00 USDC |
| Uncollectible value | 5.00 USDC |
| Gates fully paid in settlement order | 2 of 5 |
| Gates with a loss | 3 of 5 |

Settlement order detail: gate 101 collects 2.00, gate 102 collects 2.00,
gate 103 collects 1.00 of 2.00, gates 104 and 105 collect 0. First
settlements win.

## Variations

Attempts are per gate. A split such as 2+2 is two rounds, with the sync
behaviour in the Sync column between rounds. All values are USDC. Payout /
ceiling is the invariant in numbers: the payout never passes
min(locked, total cap).

| Scenario | Gates x attempts | Fare | Locked / cap | Order | Sync | Accepted slips | Rejected locally | Accepted | Collectible | Uncollectible | Payout / ceiling |
|---|---:|---:|---:|---|---|---:|---:|---:|---:|---:|---:|
| baseline-5-gates-forward-no-sync | 5 x 4 | 0.50 | 5 / 5 | forward | none | 20 | 0 | 10.00 | 5.00 | 5.00 | 5.00 / 5.00 |
| two-gates | 2 x 4 | 0.50 | 5 / 5 | forward | none | 8 | 0 | 4.00 | 4.00 | 0.00 | 4.00 / 5.00 |
| ten-gates | 10 x 4 | 0.50 | 5 / 5 | forward | none | 40 | 0 | 20.00 | 5.00 | 15.00 | 5.00 / 5.00 |
| low-fare-0.10 | 5 x 4 | 0.10 | 5 / 5 | forward | none | 20 | 0 | 2.00 | 2.00 | 0.00 | 2.00 / 5.00 |
| high-fare-2.00-local-cap | 5 x 4 | 2.00 | 5 / 5 | forward | none | 10 | 10 | 20.00 | 4.00 | 16.00 | 4.00 / 5.00 |
| locked-below-cap | 5 x 4 | 0.50 | 3 / 5 | forward | none | 20 | 0 | 10.00 | 3.00 | 7.00 | 3.00 / 3.00 |
| cap-below-locked | 5 x 4 | 0.50 | 10 / 2 | forward | none | 20 | 0 | 10.00 | 2.00 | 8.00 | 2.00 / 2.00 |
| reverse-settlement-order | 5 x 4 | 0.50 | 5 / 5 | reverse | none | 20 | 0 | 10.00 | 5.00 | 5.00 | 5.00 / 5.00 |
| round-robin-settlement | 5 x 4 | 0.50 | 5 / 5 | round-robin | none | 20 | 0 | 10.00 | 5.00 | 5.00 | 5.00 / 5.00 |
| uneven-gates-and-fares | 5 x 3 | 1.00/0.50/0.25 | 5 / 5 | forward | none | 15 | 0 | 7.50 | 5.00 | 2.50 | 5.00 / 5.00 |
| sync-registry-only-no-settlement | 5 x 2+2 | 0.50 | 5 / 5 | forward | registry-only | 20 | 0 | 10.00 | 5.00 | 5.00 | 5.00 / 5.00 |
| settle-and-sync-full-first-wave | 5 x 2+2 | 0.50 | 5 / 5 | forward | settle-and-sync | 10 | 10 | 5.00 | 5.00 | 0.00 | 5.00 / 5.00 |
| settle-and-sync-partial-first-wave | 5 x 1+3 | 0.50 | 5 / 5 | forward | settle-and-sync | 20 | 0 | 10.00 | 5.00 | 5.00 | 5.00 / 5.00 |

How to read the variations:

- Gate count and fare scale the accepted value, never the collectible
  value. Two gates accept 4.00 and collect all of it. Ten gates accept
  20.00 and still collect 5.00, leaving 15.00 uncollectible across 8 of
  10 gates. A 0.10 fare keeps five gates inside the ceiling.
- A gate does reject locally once its own queue reaches the ceiling. At a
  2.00 fare each gate accepts 2 of 4 attempts and rejects the rest, so
  accepted value is 20.00 rather than 40.00. Slips are indivisible, so
  payout stops at 4.00 and a 1.00 remainder is stranded: no 2.00 slip fits
  it. A later smaller slip can still fit a remainder, which the uneven
  fares scenario shows when gate 103 collects one 0.50 slip of its 1.50.
- The ceiling is whichever is smaller. Locked 3 against a cap of 5 pays
  3.00. Locked 10 against a cap of 2 pays 2.00. Raising one side alone
  does not raise the payout.
- Settlement order redistributes the loss, it does not change the totals.
  Reverse order pays gates 105 and 104 in full, gate 103 half, and gates
  101 and 102 nothing. Round-robin settlement, one slip per gate in turn,
  pays every gate 1.00 of 2.00, so no gate is fully paid and every gate
  carries part of the loss. An operator choosing an order is choosing who
  loses, not how much.
- Sync alone shrinks nothing. With a registry sync between rounds but no
  settlement, the settled total on chain has not moved and other gates'
  queues are still invisible, so the result is identical to the baseline:
  10.00 accepted, 5.00 uncollectible.
- Settle-and-sync helps only as far as the settled wave reaches. When the
  first wave fills the ceiling, every second-round slip is rejected
  locally against the synced settled total and uncollectible value is
  0.00. When the first wave settles only 2.50 of the 5.00 ceiling, the
  remaining headroom is raced again by all five gates and the loss
  returns in full: 10.00 accepted, 5.00 uncollectible, with gate 101
  collecting 2.00, gate 102 collecting 1.50 and gates 103 to 105
  collecting 0.50 each.

## How an operator prices it

The Pilot stop in the live demo includes the same arithmetic as a risk
calculator. Lower total caps, shorter pass expiry, gate-bound slips,
frequent sync and settlement before pass expiry shrink the envelope.
A parking gate with a 0.50 fare, two offline gates and at most two slips
per pass per gate has a worst accepted value of 2.00 per pass before sync.
If the operator tolerates 0.50 loss per pass, the locked ceiling
from the calculator is 1.50, or the gate accepts fewer slips before sync.

## Limits of this measurement

Each scenario starts from a fresh pass with nothing settled, and settlement
is applied arithmetically against the vault ceiling rather than submitted
on chain. This is a bound and a policy tool, not a field loss rate. The
field race frequency has never been observed.
