# FareLine

[![CI](https://github.com/andiPangeranm142/fareline/actions/workflows/ci.yml/badge.svg)](https://github.com/andiPangeranm142/fareline/actions/workflows/ci.yml)

Offline fares for transport and events, settled on Stellar.

**Live demo:** https://fareline.pages.dev (Stellar testnet).

**Demo video:** https://youtu.be/a-hh3QT08rU

A passenger locks funds in a Soroban vault and registers a device signing key
with hard spending caps. After that, signing a fare slip needs no network.
The gate verifies the slip locally against the pass registry it synced while
it still had signal, queues accepted slips, and settles them on chain in
atomic batches of up to 32 slips, with larger queues chunked by the gate. Settlement re-verifies every ed25519 signature inside the vault,
enforces the registered route fare, zone, caps and expiry, burns a nonce
nullifier so no slip can settle twice, and pays the gate through its muxed
payout address: a W address (muxed contract, CAP-84) per seeded gate, so
every transfer event names the gate that earned the fare.

The guarantee is locked funds plus caps, not offline magic. The limits are
stated plainly in the app and in [docs/limits.md](docs/limits.md), with
attack buttons a judge can run against a real slip and the real vault.

## Run it

Prerequisites: Node.js 18 or newer with npm for the app and demo. The
contract tests additionally need a Rust toolchain with `cargo`
(https://rustup.rs). Nothing else is required to run the demo.

```sh
cd app && npm install && npm run dev
```

Then open the printed local address. The demo creates its own Friendbot
funded testnet accounts in the browser, so no wallet or keys are needed.
Fares lock in Circle testnet USDC: before a pass opens, the app adds a
USDC trustline if needed and swaps 10 test XLM for at least 6 USDC on the
Stellar DEX testnet order book, and stops with an honest error if the swap
fails. Test XLM only pays fees and funds that swap.
Production build: `npm run build`. App tests: `npm test` in `app/`
(64 tests). Contract tests: `cargo test` at the repo root (23 tests,
Rust toolchain required).

Judge path, one screen: open the live demo and press **Run the full trial**
in the hero or on the Trial stop. It funds demo accounts, locks a pass, signs a slip, syncs
the gate, cuts the network, verifies offline while a counter proves
**0 network attempts** (fetch and XHR both counted), shows the slip
must-settle-by deadline, settles on chain with the transaction link, then
runs a five attack tour against the settled slip: chain replay, tampered
fare, wrong gate, expired slip and over-cap, each rejected by a named rule
with the offline attacks counted at 0 network attempts. The Passenger, Gate
and Operator stops run the same flow manually; the gate queue shows a
must-settle-by clock per slip (slip expiry plus the 7 day vault settlement
grace), the gate registry shows its sync age with a stale warning after 15
minutes, and every settled slip leaves a receipt with its transaction link
in the Gate and Operator trails. The Operator stop also exports the shift
as CSV, checks the live vault invariant (settled against locked and caps)
from chain, and issues operator-funded event passes for attendee device
keys. Demo keys live only in that browser with no backup or restore
flow: clearing site data loses the organizer key that refunds unspent
event pass funds after expiry, so keep the browser profile until passes
expire and refunds are done. Demo keys can optionally be PIN encrypted
in the browser. The gate queue exports to a passphrase-encrypted backup file (PBKDF2 plus AES-GCM, checksum verified, plain export still available and labelled unencrypted) and imports on a replacement gate with validation and duplicate skipping, the passenger ticket opens a full-screen large QR, camera scanning falls back to a local QR decoder where BarcodeDetector is unavailable, and the gate shows remaining locked balance, remaining cap and the registered payout for the selected gate. The Pilot
stop shows the operator pilot plan, and the Limits stop runs tamper and
chain replay attacks.

## Proof

Everything below is on Stellar testnet and can be checked in the explorer.
Machine readable deployment and early proof record: [docs/proof.json](docs/proof.json), with the
stablecoin record in [docs/stablecoin-proof.json](docs/stablecoin-proof.json)
and the write-up in [docs/stablecoin.md](docs/stablecoin.md). The earlier
testnet XLM deployment is historical, archived in
[docs/proof-xlm.json](docs/proof-xlm.json).

| Claim | Evidence |
|---|---|
| Fare vault contract deployed (Circle testnet USDC) | [`CBXUPACZYFMW4UFAOV6B6D4KQFXNT3SOVGMSHTLBNVE3ITS4H53ZPLQT`](https://stellar.expert/explorer/testnet/contract/CBXUPACZYFMW4UFAOV6B6D4KQFXNT3SOVGMSHTLBNVE3ITS4H53ZPLQT), deploy tx [`5d22f5f7...`](https://stellar.expert/explorer/testnet/tx/5d22f5f705956b776c0beff585589f43cf39a67413b46b19ab70775335cefa02) |
| Merchant contract behind the W payout addresses | [`CA6BYLRJGOGGWWKSUZIJGZG33ZV3HC35WRL3CWU24LBD6THVEZLVV5CS`](https://stellar.expert/explorer/testnet/contract/CA6BYLRJGOGGWWKSUZIJGZG33ZV3HC35WRL3CWU24LBD6THVEZLVV5CS), deploy tx [`d6063a69...`](https://stellar.expert/explorer/testnet/tx/d6063a69835fab053720d854f3ea0e5234fc157f991085e71f4029aac625e198) |
| Gate 101 payout is a muxed contract address | `WA6BYLRJGOGGWWKSUZIJGZG33ZV3HC35WRL3CWU24LBD6THVEZLVUAAAAAAAAAAAMUYAG` (merchant contract, mux id 101) |
| Routes and gates registered with immutable fare and payout | City Loop 0.50 USDC, Airport Express 2.00 USDC, Stadium Shuttle 1.25 USDC. Route txs `912424b3...`, `8483c440...`, `94141072...`; gate txs `1ccea457...`, `360ba6fb...` in docs/proof.json |
| Passenger bought Circle testnet USDC on the DEX | Trustline tx [`fbf0ec04...`](https://stellar.expert/explorer/testnet/tx/fbf0ec04a97bd2831f3ae4652b4d5e332329f4ef132cfe3a0d6b4193d7bd4422), path payment tx [`2b92d941...`](https://stellar.expert/explorer/testnet/tx/2b92d941f1d14e2f15fa49a6cb768b2764a68080773aaa2bbaca96581f7ee5ff) |
| Passenger locked 5 USDC and opened pass 1 | tx [`fe342f46...`](https://stellar.expert/explorer/testnet/tx/fe342f46e4add25364453e8297029064a31e85b747e9598abcb9e3a584ee5f33) |
| Two offline slips settled in one batch to gate 101 W address | tx [`1bd791c3...`](https://stellar.expert/explorer/testnet/tx/1bd791c34a74f2470039fbd38a6c7a57bb266a6c9a216e46495cbbdcb2bd8fdb), total 1.00 USDC |
| Stadium shuttle slip settled to gate 102 W address | tx [`3618331a...`](https://stellar.expert/explorer/testnet/tx/3618331a1ee6f397828b7777fd2d5b602d5229b95315ecf73d5119a57922bdcf), total 1.25 USDC |
| Replay of a settled slip is rejected | Simulation after settlement returns the nullifier error, recorded in docs/proof.json. The Limits stop repeats this live. |
| Refund after expiry and closed-pass rejection | Pass 19, a short lived four minute proof pass, locked 2 USDC ([tx `4814acd1...`](https://stellar.expert/explorer/testnet/tx/4814acd18ea957ca74aa104eb82fed7ea037e865d0ed9a2a09c90d8b7fe431d4)), one 0.50 USDC slip settled ([tx `194f3b59...`](https://stellar.expert/explorer/testnet/tx/194f3b5946012eab8d6b5b026395723ea839b51004987beac8eda3281682d7ea)), the remaining 1.50 USDC refunded after expiry ([tx `eb470113...`](https://stellar.expert/explorer/testnet/tx/eb470113f84fa78b8cd7deee423d122fd713aad22c5e5e97d51c66af5578fc93)). A second slip from the closed pass was then rejected by the gate registry check and by the vault with PassClosed, landing on chain as failed [tx `5abe6eb8...`](https://stellar.expert/explorer/testnet/tx/5abe6eb85705beef2eb3a00ced9927f59d27d6a3677b733f17486e233e999c90). Record: [docs/refund-proof.json](docs/refund-proof.json), rerun with `node app/scripts/refund-proof.mjs` |
| Contract tests, including attack cases | 23 tests pass (22 vault, 1 merchant): `cargo test` ([contracts/fare-vault/src/test.rs](contracts/fare-vault/src/test.rs)) |
| App logic tests | 64 tests pass: `cd app && npm test` (slip logic, seeded property tests, receipts and CSV escaping, sync freshness, invariant, PIN keystore, network-attempt counter, queue backup, pass headroom, gate batch isolation and operator risk arithmetic) |
| End-to-end demo path with fresh accounts | `node app/scripts/e2e.mjs` funds, locks, signs, verifies offline, settles, proves replay and tamper rejection |
| Passenger and gate as separate processes | `node app/scripts/two-session/run.mjs` runs the passenger to exit, then the gate as a second process that syncs its registry from chain events, verifies the slip offline under a network guard, and settles. Recorded run and limits: [docs/two-session-proof.md](docs/two-session-proof.md) |
| Outside tester run (two browser profiles, not two phones) | Maskur, a real outside operator/user, ran the written guide himself on 21 Dec 2026: Pass 8, offline ACCEPT with 0 internet calls while checking, duplicate REJECT, settle [tx `e4631437...`](https://stellar.expert/explorer/testnet/tx/e4631437518586db2e1477a3d2a99647a36c1b7a01f461857d2b5f9387a26ccc) 0.5 USDC at gate 101, about 6 minutes, ease 6/10. His criticism and the fixes it caused: [docs/outside-tester.md](docs/outside-tester.md) |
| Two physical phones, airplane mode | 27 Dec 2026: Andi on the passenger phone and Ajeng on the gate phone ran FareLine on two physical phones. The gate phone synced Pass 24 while online, then both phones went to airplane mode; the gate scanned the passenger QR, verified offline with ACCEPT and 0 internet calls while checking, rejected a second scan of the same QR as a duplicate, and settled after signal returned: [tx `d108463d...`](https://stellar.expert/explorer/testnet/tx/d108463d968aa1594f3fcc61f1bfa236d4e7109b42f432f15b41af66b42002fd), 0.5 USDC, gate 101, ledger 6462608, successful on Horizon. Screenshots and the gate screen recording: [evidence folder](https://drive.google.com/drive/folders/1UmloC5ogogr83MMZD_5mr8Jwj9RoHy-g). Record and honest scope: [docs/two-phone-proof.md](docs/two-phone-proof.md) |
| Venue operator tried it and objected | 27 Dec 2026: Sugeng Rahayu, parking attendant in front of Pasar Boja market, Kendal, Central Java, tried FareLine. Signal drops when the market is crowded, worst queue 07.00 to 09.00, biggest objection: it must stay easy for staff who do not use complicated apps, must not make people wait, and needs a clear answer if the gate phone dies or errors. After trying it he said offline use helps, with buttons kept easy. Translated from Indonesian, original kept: [docs/venue-operator.md](docs/venue-operator.md). Not a customer or pilot |
| Multi-gate offline race, measured | Deterministic rerunnable matrix, 13 scenarios with real ed25519 slips verified offline per gate: gates 2/5/10, fares 0.10 to 2.00 and mixed, locked versus cap both ways, settlement order forward/reverse/round-robin, sync none/registry-only/settle-and-sync. Baseline 5 gates accepted 10.00 USDC, collectible 5.00, uncollectible 5.00. Payout never exceeded min(locked, total cap) in any scenario; order chooses who loses, not how much. No new on-chain transaction is claimed. Rerun `node app/scripts/multi-gate-race.mjs`, record [docs/multi-gate-race.md](docs/multi-gate-race.md) |
| Pasar Boja pilot kit | Shadow pilot kit built from Sugeng Rahayu objections: three mornings 07.00 to 09.00 beside cash, written loss tolerance, dead-phone queue backup drill, measured queue time and settlement completeness. Ready to run, not agreed or claimed as a pilot: [docs/pilot-kit-pasar-boja.md](docs/pilot-kit-pasar-boja.md) |
| Offline benchmark and fuzzing | `node app/scripts/benchmark.mjs` signs, decodes and verifies 2,000 slips locally with 0 network calls. The app suite includes a fuzz run of 500 corrupted slip codes, all rejected. Architecture and CAP-84 notes: [docs/architecture.md](docs/architecture.md) |
| Browser QA of the production build | `node app/scripts/qa.mjs` drives the one-screen trial plus the manual flow at 390px and desktop, asserting the offline counter reads 0 and the queue clock renders |

Demo data note: seeded route names and gate names live in the app registry
because names are display data. Fares, zones, gate payouts and mux ids are
registered on chain and enforced by the vault. The demo locks Circle
testnet USDC through its Stellar Asset Contract
`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (issuer
`GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`), bought with
Friendbot test XLM on the Stellar DEX. Testnet USDC has no value and no
mainnet balance is claimed. The earlier testnet XLM deployment is
historical and archived in docs/proof-xlm.json.

## Judge verify in 10 seconds

```sh
cd app && npm install && node scripts/judge-verify.mjs
```

Read-only, no keys: it checks the vault token is the Circle testnet USDC
SAC, gate 101 payout is the muxed contract W address with mux id 101, the
outside-operator settle transaction succeeded at ledger 6369449, its
nullifier is burned, the refund proof pass 19 is closed with locked 2,
settled 0.5 and refunded 1.5 USDC, and gate route totals read from chain.

## Contract invariants, proven and bounded

Proven by the contract tests and the live proof above, not asserted:

- Settled per pass never exceeds the smaller of locked balance and total
  cap, and no slip exceeds the per-slip cap. Checked arithmetic throughout.
- A slip settles only with a valid device signature over pass, route,
  gate, zone, amount, nonce and expiry, the exact registered fare and
  zone, an active route, slip expiry inside pass expiry, and settlement
  inside the 7 day grace while the pass is open.
- Each pass and nonce settles at most once while its nullifier entry is
  live. Persistent entries extend to 500,000 ledgers on write only below
  the 100,000 ledger threshold, and a new testnet entry starts at 120,960
  ledgers (about 7 days), so a fresh 7 day pass plus grace needs a keeper
  extension. Measured live 29 Dec 2026: pass 24 had 89,775 ledgers left
  against a settlement deadline about 210,000 ledgers out, and pass 1 was
  archived. `node app/scripts/ttl-keeper.mjs --pass 24` monitors
  liveUntilLedgerSeq against expiry plus grace and can submit
  ExtendFootprintTTL; anyone may pay. Rules: [docs/settlement-rules.md](docs/settlement-rules.md).
- Payout can only reach the immutable registered gate payout, a muxed W
  address per seeded gate. With 50 gates the operator still runs one
  merchant contract: each gate id is a mux id, transfer events name the
  gate, and no per-gate account, trustline or off-chain mapping table can
  drift from the books.
- Route fare, zone and gate payout are immutable. The admin can pause new
  passes only; settlement and refund stay open.
- Refund opens only after pass expiry and closes the pass, which also
  closes the settlement grace window for unsettled slips.

Bounded risk envelope, in one line per pass: settled is at most
min(locked, total cap), so if offline gates accept value A from one pass,
the operator amount that cannot settle is at most A minus min(locked,
total cap), and a stolen device key can spend at most the total cap.
Lower caps and shorter expiry shrink the envelope linearly.

Measured settlement fees on testnet (Horizon fee_charged, not a mainnet
quote): outside-operator single slip 117,108 stroops, gate 102 single slip
248,344 stroops, refund proof single slip 33,114 stroops, gate 101 two
slip batch 1,104,964 stroops. Testnet resource fees vary widely, so no
per-slip mainnet cost is claimed from these numbers; the batch cap of 32
exists so one transaction stays inside Soroban resource limits, and the
gate chunks larger queues instead of failing.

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
  rejects the batch and consumes no nullifiers. The gate therefore
  preflights each chunk of at most 32 slips (the vault MAX_BATCH) by
  simulation, quarantines any slip the vault would reject with its reason,
  and settles the good slips chunk by chunk, so one poison slip cannot
  block a queue and the contract never settles partially.
- Caps are enforced twice: per slip and total, against the locked balance.
  That bound is what makes offline acceptance safe to price.
- No early refund. Gates may hold unsettled slips accepted in good faith,
  and the locked balance is their guarantee until pass expiry. Unspent
  funds refund after expiry.
- The admin key can only pause new passes. Settlement and refunds always
  stay open, so locked funds can never be trapped by the operator.
- Slips settle up to 7 days after presentation expiry, so a gate that was
  offline for a weekend can still collect, but only while the pass is
  still open: a refund after pass expiry closes the pass and blocks late
  settlement. Gates settle before pass expiry; the queue clock says so.

## Judging highlights

| Criterion | Where FareLine answers it |
|---|---|
| Working product, 30 | Live demo with a complete passenger, gate and operator flow on testnet. Real lock, real offline signing and verification with the network cut in the app, real batch settlement to W addresses, real reconciliation. Proof table above, e2e script, browser QA script. |
| Innovation, 25 | Fare vertical rules instead of general offline payments: fixed route fares, zones, gate identity, pass expiry and caps are all enforceable on chain. Muxed contract payout addresses (CAP-84, protocol 30) give per-gate reconciliation from transfer events. Honest risk pricing with runnable attack demos instead of offline double-spend claims. |
| Market fit, 25 | Built for the places fares actually fail: tunnels, stadiums, rural routes, event gates with dead signal. Operators keep fixed pricing and per-gate books. Passengers need no signal at the gate and no card network. The Pilot stop in the app and [docs/market.md](docs/market.md) lay out three concrete pilot paths (stadium gate, campus shuttle, rural route), a two week shadow-first pilot, pricing labelled as assumption, success targets and what is not proven yet. A real parking gate operator at Pasar Boja market tried it and objected on ease of use and dead-phone recovery ([docs/venue-operator.md](docs/venue-operator.md)). No customer or pilot is claimed. |
| Code quality, 20 | Two small contracts with one job each, 23 contract tests including forged signature, tamper, replay, cap, atomicity and MAX_BATCH boundary cases, 64 app logic tests including seeded property and fuzz tests, typed errors, events, TTL extension, checked arithmetic. Frontend logic separated into slip, records, keystore, chain and UI modules. |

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
| Attack tour after trial settlement | Five named attacks rejected against the real settled slip, offline ones at 0 network attempts | Security claims demonstrated, not asserted | Operator sees the exact rules that protect the fare box | Same verification code path as the gate, no demo-only logic |
| Receipt trail and shift CSV export | Every settled slip listed with explorer link, CSV downloads | Per-slip audit trail beside per-gate totals | Shift closing in the operator books, formula-injection escaped | Pure records module with unit tests |
| Sync freshness and route sync from chain | Gate shows sync age and stale warning, route fare and active flag read from chain | Offline trust window is explicit and bounded | Staff know when a registry is too old to trust | Closed pass and inactive route rejected offline |
| Operator-funded event pass | Organizer locks for an attendee device key with short expiry, issued passes listed | Event onboarding without attendee funding | Stadium and event gates, refund to organizer after expiry | Same vault open_pass path, no contract change |
| Live vault invariant panel | Settled, refunded, locked and caps read from chain and checked | Invariant stated and verified in the open | Finance can verify the bound at any time | Evaluated by a tested pure function |
| Gate queue backup export and import | Judge exports queued slips, imports them back, duplicates skipped and reported | Unsettled fares survive a dead gate phone | Operator shift records hold the only copy that matters | Pure validated module, unit tested |
| Large QR and fallback camera decoder | Full-screen ticket QR, jsQR decoding where BarcodeDetector is missing | Gate scanning works on browsers without native detection | Faster gate presentation, paste code still available | Same signed slip, no new trust path |
| Optional PIN-encrypted keystore | Protect, lock and unlock demo keys in the browser | Honest short-PIN limits stated in the UI | Casual phone access does not expose keys | WebCrypto PBKDF2 plus AES-GCM, unit tested |

## Repository layout

- `contracts/fare-vault` - vault, passes, routes, gates, batch settlement
- `contracts/merchant-account` - contract behind the gate W payout addresses
- `app/src/main.js` - passenger, gate, operator and limits screens
- `app/src/slip.js` - canonical slip, signing, offline verification
- `app/src/records.js` - settlement receipts, shift CSV, sync freshness, vault invariant, pass headroom
- `app/src/queue-backup.js` - gate queue backup export and validated import
- `app/src/keystore.js` - optional PIN-encrypted demo key storage
- `app/src/stellar.js` - RPC, simulation, invocation, muxed addresses
- `app/scripts/stablecoin-proof.mjs` - Circle testnet USDC deployment and proof flow
- `app/scripts/register-route2-usdc.mjs` - register the Airport Express route on the USDC vault
- `app/scripts/deploy.mjs` - historical testnet XLM deployment and proof flow (guarded, would overwrite the USDC demo config)
- `app/scripts/e2e.mjs` - fresh account end-to-end demo path
- `app/scripts/two-session/` - passenger and gate as separate processes, slip code file handoff
- `app/scripts/qa.mjs` - browser QA with screenshots
- `app/scripts/judge-verify.mjs` - read only live testnet checks
- `app/scripts/refund-proof.mjs` - refund and closed pass proof flow
- `app/src/batch-plan.js` - gate queue chunking and bad slip quarantine
- `docs/` - limits, market notes, proof record, screenshots

## Interface

The demo is styled as a departure board gate: signal yellow field, ink
signage type, vermilion punch accents, square perforated ticket panels with
hard shadows, and the route line as navigation. No dark dashboard, no
gradient. Mobile first, with the one-screen judge trial as the first stop.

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
