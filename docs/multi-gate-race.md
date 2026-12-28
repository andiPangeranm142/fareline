# Multi-gate offline race, measured

FareLine does not prevent two disconnected gates from both accepting valid
slips. A slip is bound to one gate, so the race is separate signed slips
for separate gates before any gate syncs or settles. This document measures
that race instead of describing it in the abstract.

Rerun it:

```sh
cd app && node scripts/multi-gate-race.mjs
```

The script uses one real ed25519 device key, signs 20 gate-bound slips, and
verifies each slip offline with only that gate registry, queue and seen
nullifiers. It makes no network call and no new on-chain transaction. The
settlement ceiling is then applied in settlement order against
min(locked, total cap), the same ceiling the vault enforces.

## Measured run

Pass: locked 5 USDC, total cap 5 USDC, fare 0.50 USDC. Five offline gates,
four slips accepted at each gate.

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

Settlement order detail: gate 1 collects 2.00, gate 2 collects 2.00,
gate 3 collects 1.00 of 2.00, gates 4 and 5 collect 0. First settlements
win. The operator loss is bounded by accepted value minus
min(locked, total cap). It is not zero, and FareLine does not claim zero.

## How an operator prices it

The Pilot stop in the live demo includes the same arithmetic as a risk
calculator. Lower total caps, shorter pass expiry, gate-bound slips,
frequent sync and settlement before pass expiry shrink the envelope.
A parking gate with a 0.50 fare, two offline gates and at most two slips
per pass per gate has a worst accepted value of 2.00 per pass before sync.
If the operator tolerates 0.50 loss per pass, the locked ceiling
from the calculator is 1.50, or the gate accepts fewer slips before sync.

This is a bound and a policy tool, not a field loss rate. The field race
frequency has never been observed.
