# FareLine

Offline fares for transport and events, settled on Stellar.

**Live demo:** https://fareline.andipangeranm142.workers.dev (Stellar testnet)

A passenger locks funds in a Soroban vault and registers a device signing key
with hard spending caps. After that, signing a fare slip needs no network.
The gate verifies the slip locally against the pass registry it synced while
it still had signal, queues accepted slips, and settles them in one batch on
chain. Settlement re-verifies every ed25519 signature inside the vault,
enforces the registered route fare, zone, caps and expiry, burns a nonce
nullifier so no slip can settle twice, and pays the gate through its muxed
payout address: a W address (muxed contract, CAP-84) per seeded gate, so
every transfer event names the gate that earned the fare.

The guarantee is locked funds plus caps, not offline magic. The limits are
stated plainly in the app and in [docs/limits.md](docs/limits.md), with
attack buttons a judge can run against a real slip and the real vault.

## Run it

```sh
cd app && npm install && npm run dev
```

Then open the printed local address. The demo creates its own Friendbot
funded testnet accounts in the browser, so no wallet or keys are needed.
Production build: `npm run build`. Tests: `npm test` in `app/`, and
`cargo test` at the repo root for the contracts.

Judge path, one screen: open the live demo and press **Run the full trial**
on the Trial stop. It funds demo accounts, locks a pass, signs a slip, syncs
the gate, cuts the network, verifies offline while a counter proves
**0 network attempts** (fetch and XHR both counted), shows the slip
must-settle-by deadline, then settles on chain with the transaction link.
The Passenger, Gate and Operator stops run the same flow manually; the gate
queue shows a must-settle-by clock per slip (slip expiry plus the 7 day
vault settlement grace) with the earliest deadline called out. The Pilot
stop shows the operator pilot plan, and the Limits stop runs tamper and
chain replay attacks.

## Proof

Everything below is on Stellar testnet and can be checked in the explorer.
Full machine readable record: [docs/proof.json](docs/proof.json).

| Claim | Evidence |
|---|---|
| Fare vault contract deployed | [`CDT6L3P7I7P5FMW4SWKDOGWR7HAAXCXAAB7CO4PTKY3FYIJKNFJUPYLE`](https://stellar.expert/explorer/testnet/contract/CDT6L3P7I7P5FMW4SWKDOGWR7HAAXCXAAB7CO4PTKY3FYIJKNFJUPYLE), deploy tx [`8fddadf4...`](https://stellar.expert/explorer/testnet/tx/8fddadf4f4a405f626f9704552f27bb349fca89a922f5813b2f3a5acc195b6f6) |
| Merchant contract behind the W payout addresses | [`CD3D65VJXVNZEMFPYTNYX7TASEZF6EDLIVZGLT33QGI3CO2BYNXCTJET`](https://stellar.expert/explorer/testnet/contract/CD3D65VJXVNZEMFPYTNYX7TASEZF6EDLIVZGLT33QGI3CO2BYNXCTJET), deploy tx [`605058b8...`](https://stellar.expert/explorer/testnet/tx/605058b87d8da9e654ca4dfa4f37553f6150b0f6498cd11fd67a6fc94af12f4c) |
| Gate 101 payout is a muxed contract address | `WD3D65VJXVNZEMFPYTNYX7TASEZF6EDLIVZGLT33QGI3CO2BYNXCSAAAAAAAAAAAMUS2K` (merchant contract, mux id 101) |
| Routes and gates registered with immutable fare and payout | Route txs `99a91043...`, `00b9e5b2...`, `107c33a3...`; gate txs `93950bbb...`, `47c39deb...` in docs/proof.json |
| Passenger locked 5 XLM and opened pass 1 | tx [`615aec21...`](https://stellar.expert/explorer/testnet/tx/615aec21c5694721d84b2305ef0da6ac0b5cf8074daa5f6dbcb8a2e1e4cdbdfe) |
| Two offline slips settled in one batch to gate 101 W address | tx [`a29ebd0e...`](https://stellar.expert/explorer/testnet/tx/a29ebd0e5d02d42be1bacb30d2dbd2556c02a6f9d9fc926bdbc2717c354cb262), total 1 XLM |
| Stadium shuttle slip settled to gate 102 W address | tx [`a04c00a5...`](https://stellar.expert/explorer/testnet/tx/a04c00a55d4c9bfbe1d37d4ca2ea286ba831aad34f77e64e6fa8245f30fad071), total 1.25 XLM |
| Replay of a settled slip is rejected | Simulation after settlement returns the nullifier error, recorded in docs/proof.json. The Limits stop repeats this live. |
| Contract tests, including attack cases | 21 tests pass: `cargo test` ([contracts/fare-vault/src/test.rs](contracts/fare-vault/src/test.rs)) |
| App logic tests | 11 tests pass: `cd app && npm test` (slip logic, must-settle-by window, network-attempt counter) |
| End-to-end demo path with fresh accounts | `node app/scripts/e2e.mjs` funds, locks, signs, verifies offline, settles, proves replay and tamper rejection |
| Passenger and gate as separate processes | `node app/scripts/two-session/run.mjs` runs the passenger to exit, then the gate as a second process that syncs its registry from chain events, verifies the slip offline under a network guard, and settles. Recorded run and limits: [docs/two-session-proof.md](docs/two-session-proof.md) |
| Browser QA of the production build | `node app/scripts/qa.mjs` drives the one-screen trial plus the manual flow at 390px and desktop, asserting the offline counter reads 0 and the queue clock renders, screenshots in [docs/screenshots](docs/screenshots) |

Demo data note: seeded route names and gate names live in the app registry
because names are display data. Fares, zones, gate payouts and mux ids are
registered on chain and enforced by the vault. The demo locks testnet XLM
through its Stellar Asset Contract. The vault takes any SEP-41 token
address at deployment, so a stablecoin SAC is the same integration with a
different constructor argument. No stablecoin balance is claimed here.

## How it works

```mermaid
flowchart LR
  P[Passenger phone] -->|lock funds, register device key and caps| V[Fare vault contract]
  P -->|sign fare slip offline, QR or code| G[Gate validator]
  G -->|sync pass registry while online| V
  G -->|verify locally, queue, reject local replay| G
  G -->|settle batch when signal returns| V
  V -->|verify signatures, caps, nullifiers| V
  V -->|pay muxed W address per gate| M[Merchant contract]
  O[Operator] -->|reconciliation per gate and route| V
```

Slip format: the device key signs the UTF-8 string
`FARELINE1|passId|routeId|gateId|zone|amountStroops|nonce|expiry`.
The same string is built in [app/src/slip.js](app/src/slip.js) and in
[contracts/fare-vault/src/lib.rs](contracts/fare-vault/src/lib.rs), so the
gate check offline and the vault check on chain are the same verification.

Contract rules that carry the product:

- Route fare and zone are immutable once registered. A price change is a
  new route id, so an offline slip can never be repriced.
- Gate payout is immutable. Slips bind the gate id, so a compromised owner
  key cannot redirect fares that gates already accepted offline.
- Settlement is permissionless and atomic. Anyone may submit a batch
  because funds can only reach the registered gate payout. One bad slip
  rejects the batch and consumes no nullifiers, so the gate drops it and
  resubmits.
- Caps are enforced twice: per slip and total, against the locked balance.
  That bound is what makes offline acceptance safe to price.
- No early refund. Gates may hold unsettled slips accepted in good faith,
  and the locked balance is their guarantee until pass expiry. Unspent
  funds refund after expiry.
- The admin key can only pause new passes. Settlement and refunds always
  stay open, so locked funds can never be trapped by the operator.
- Slips settle up to 7 days after presentation expiry, so a gate that was
  offline for a weekend can still collect.

## Judging highlights

| Criterion | Where FareLine answers it |
|---|---|
| Working product, 30 | Live demo with a complete passenger, gate and operator flow on testnet. Real lock, real offline signing and verification with the network cut in the app, real batch settlement to W addresses, real reconciliation. Proof table above, e2e script, browser QA script. |
| Innovation, 25 | Fare vertical rules instead of general offline payments: fixed route fares, zones, gate identity, pass expiry and caps are all enforceable on chain. Muxed contract payout addresses (CAP-84, protocol 30) give per-gate reconciliation from transfer events. Honest risk pricing with runnable attack demos instead of offline double-spend claims. |
| Market fit, 25 | Built for the places fares actually fail: tunnels, stadiums, rural routes, event gates with dead signal. Operators keep fixed pricing and per-gate books. Passengers need no signal at the gate and no card network. The Pilot stop in the app and [docs/market.md](docs/market.md) lay out three concrete pilot paths (stadium gate, campus shuttle, rural route), a two week shadow-first pilot, pricing labelled as assumption, success targets and what is not proven yet. No customer or pilot is claimed. |
| Code quality, 20 | Two small contracts with one job each, 21 contract tests including forged signature, tamper, replay, cap and atomicity cases, 11 app logic tests, typed errors, events, TTL extension, checked arithmetic. Frontend logic separated into slip, chain and UI modules. |

### Feature value by criterion

Rules shape the build: judges clone, build and run the project and check it
on chain, an unconfirmed claim counts as not done, and a tie goes to the
higher Working product score. So every feature below exists to be run and
checked, not to lengthen a feature list. Work is from the submission period
and the repository at the deadline is what gets judged.

| Feature | Working 30 | Innovation 25 | Market 25 | Code 20 |
|---|---|---|---|---|
| Lock funds, device key, caps in the vault | Judge locks real testnet funds in one click | Caps become enforceable fare rules | Operator risk bound is known before gates open | Checked arithmetic, typed errors, attack tests |
| Offline slip signing and gate verification with network cut | Judge proves ACCEPT with no network in the app | Fare, zone, gate and expiry bound in one signature | Works in tunnels, stadiums and rural routes | One canonical message shared by app and contract |
| Local replay rejection plus vault nullifier | Judge replays a slip and watches both layers reject | Double-spend bound stated and enforced, not hidden | Operators can price residual race risk | Atomic batch, no nullifier consumed on failure |
| Batch settlement to muxed W payout per gate | Judge settles and opens the explorer transaction | CAP-84 muxed contract addresses in a real fare flow | Per-gate books match operator accounting | Permissionless settlement, immutable payout |
| Operator reconciliation from chain totals | Judge loads totals that match settled slips | Reconciliation from transfer events and vault state | Shift-end closing without spreadsheets | Read paths separated from write paths |
| Limits stop with runnable attacks | Judge runs tamper and replay against the real vault | Honest risk pricing instead of offline magic claims | Trust story an operator can evaluate | Threat model documented in docs/limits.md |

## Repository layout

- `contracts/fare-vault` - vault, passes, routes, gates, batch settlement
- `contracts/merchant-account` - contract behind the gate W payout addresses
- `app/src/main.js` - passenger, gate, operator and limits screens
- `app/src/slip.js` - canonical slip, signing, offline verification
- `app/src/stellar.js` - RPC, simulation, invocation, muxed addresses
- `app/scripts/deploy.mjs` - testnet deployment and proof flow
- `app/scripts/e2e.mjs` - fresh account end-to-end demo path
- `app/scripts/two-session/` - passenger and gate as separate processes, slip code file handoff
- `app/scripts/qa.mjs` - browser QA with screenshots
- `docs/` - limits, market notes, proof record, screenshots

## Limits

Read [docs/limits.md](docs/limits.md) before judging the offline claim. In
short: two gates that never talk to each other can both accept valid slips
from one passenger. First settlements win until the locked total cap is
reached. The operator loss is bounded by the caps it chose to honour, and
the mitigations are lower caps, shorter pass expiry and frequent gate sync.
That is the honest shape of every offline fare system, and FareLine makes
the bound explicit and enforceable instead of hiding it.

## License

MIT. See [LICENSE](LICENSE).
