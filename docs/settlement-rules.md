# Settlement conflict rules, as deployed

These rules describe the deployed vault exactly. They are not aspirational:
the contract source is `contracts/fare-vault/src/lib.rs`, and the race
outcomes below are covered by contract tests
(`expired_slip_settles_within_grace_but_not_after`,
`refund_after_expiry_closes_the_settlement_grace_window`,
`route_and_gate_registration_are_immutable`,
`pause_blocks_new_passes_but_not_settlement_or_refund`).

## Who wins

| Race | Winner | Why |
|---|---|---|
| Settle confirmed before pass expiry | Gate | Slip settles, nullifier burns, settled total rises. Later refund returns only `locked - settled - refunded`. |
| Settle confirmed after slip expiry, inside 7 day grace, pass still open, route active | Gate | Grace exists for gates that were offline. `now <= slip.expiry + 7 days` is the vault check. |
| Refund confirmed at or after pass expiry before a queued settle | Passenger | Refund closes the pass. Later settle fails `PassClosed`, even inside grace. This is the sharpest edge: gates must settle before pass expiry, and the gate queue clock warns per slip. |
| Route deactivation confirmed before a queued settle | Route creator | Later settle fails `RouteInactive`, including slips signed and accepted offline before deactivation. Reactivation by the creator reopens settlement while other checks still pass. |
| Route deactivation after settle confirmed | Gate | Settled funds already paid to the registered payout. Deactivation only stops later settlement. |
| Admin pause | Nobody loses funds | Pause blocks new passes only. Settlement and refund stay open. |
| One bad slip in a batch | Whole batch rejects | Atomic batch, no nullifiers consumed. The gate preflights chunks of at most 32, quarantines the bad slip with its reason, and settles the rest. |
| Same nonce twice | First settlement | Nullifier rejects the second, even for a different slip with the same nonce. |

Check order inside `settle_batch` per slip: mixed gates, route exists,
route active, fare, zone, pass exists, pass closed, slip expiry and grace,
per-slip cap, total cap and locked balance, nullifier, signature. A slip
that fails several checks reports the earliest one.

## TTL and the settlement window

Persistent entries (pass, route, gate, nullifier, totals) extend to
500,000 ledgers on write only when remaining TTL is below 100,000 ledgers.
A new testnet persistent entry starts at the network minimum of 120,960
ledgers, about 7 days. A fresh 7 day pass plus its 7 day grace therefore
needs a keeper extension or a later write below the threshold; it is not
covered by creation alone. Measured live on 29 December 2026: pass 24 had
89,775 ledgers remaining while its settlement deadline needed about
210,000 more ledgers, and pass 1 was already archived.

Keeper, read-only by default:

```sh
cd app && node scripts/ttl-keeper.mjs --pass 24 --route 1 --gate 101
```

It reads `liveUntilLedgerSeq` from Soroban RPC, compares it with pass
expiry plus grace, and reports healthy, refresh-due, refresh-required, or
archived per entry. With `--submit` and a fee-payer secret in
`FARELINE_KEEPER_SECRET`, it sends `ExtendFootprintTTL`. Anyone may pay:
extending TTL cannot move funds, change fares, or redirect payouts.
Archived entries need restore before settlement or refund; the keeper
reports them instead of pretending extension worked.

Operator rule: run the keeper at shift start and before any pass expiry,
settle queued slips before pass expiry, sync route active flags before
going offline, and export the encrypted queue backup after busy periods.
