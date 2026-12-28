# Architecture

FareLine splits one fare into three moments, each with a different trust
assumption. Nothing in the middle moment needs a network.

## 1. Lock, while online

The passenger locks Circle testnet USDC in the Soroban fare vault and
registers an ed25519 device key with two hard caps: per slip and total.
Routes carry immutable fare and zone. Gates carry an immutable payout:
one merchant contract, one mux id per gate.

## 2. Accept, while offline

The passenger phone signs a fare slip binding pass, route, gate, zone,
fare, nonce and expiry. The gate verifies locally against the pass
registry and fare table it synced earlier: signature, fare, zone, gate,
expiry, caps, closed pass, local replay. Accepted slips queue on the
gate. Internet calls during verification: zero, counted on screen.

Honest limit: two gates that never talk can both accept valid slips.
First settlements win until the locked total cap is reached. Loss is
bounded by locked funds plus caps, never eliminated. See limits.md and
multi-gate-race.md for the measured bound.

## 3. Settle, when signal returns

Anyone submits the queued slips in atomic batches of at most 32. The
vault re-verifies every signature and rule, burns nonce nullifiers so
no slip settles twice, and pays the gate through its muxed contract
W address (CAP-84). Transfer events name the gate, so the operator
reconciles per gate and route from chain alone. A bad slip is
quarantined gate-side with the vault reason; good slips still settle.
Expired passes refund the unspent remainder and close; refunding
closes the settlement grace window, so gates settle before expiry.

## Why CAP-84

Fifty gates would normally mean fifty accounts, fifty trustlines and an
off-chain mapping from payment to gate. With muxed contract addresses
there is one merchant contract and each gate id is a mux id inside the
payout address itself. Reconciliation is a chain read, not a database
join. Gate 101 payout:
`WA6BYLRJGOGGWWKSUZIJGZG33ZV3HC35WRL3CWU24LBD6THVEZLVUAAAAAAAAAAAMUYAG`
(merchant contract, mux id 101). Judge Verify checks this live.

## Judge path

Demo Trial tab runs the whole flow on one screen. `node
app/scripts/judge-verify.mjs` re-checks six live facts read-only.
`node app/scripts/benchmark.mjs` measures offline sign, decode and
verify throughput with zero network calls. `node app/scripts/e2e.mjs`
runs a fresh-account end-to-end pass against testnet.
