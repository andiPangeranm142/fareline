# FareLine judge guide

FareLine is an offline fare wallet for transport and event gates, built for
Stellar Hacks Full Orbit on DoraHacks. A passenger locks Circle testnet
USDC in a Soroban vault and registers a device signing key with hard caps.
The gate syncs the pass registry while online, verifies signed fare slips
locally with no network, queues accepted slips, and settles them on chain
in atomic batches of up to 32 slips. Larger queues are chunked by the gate,
and a bad slip is quarantined with its vault reason instead of blocking the
rest. Settlement re-verifies signatures in the vault, enforces route fare,
zone, caps and expiry, burns nonce nullifiers, and pays each gate through
its CAP-84 muxed W payout address, so transfer events name the gate.

## Links

- Live demo (Stellar testnet): https://fareline.pages.dev
- Mirror: https://fareline.andipangeranm142.workers.dev
- BUIDL: https://dorahacks.io/build/55670
- Repository: https://github.com/andiPangeranm142/fareline
- Demo video: https://youtu.be/a-hh3QT08rU
- Contest deadline: 29 Dec 2026 20:00 UTC, 30 Dec 2026 03:00 WIB
- Judging: Working product 30, Innovation 25, Market fit 25, Code quality 20

## Fastest judge path

1. Open the live demo and press **Run the full trial** in the hero or on the Trial stop.
   It funds demo accounts, locks a pass, signs a slip, syncs the gate, cuts
   the network, verifies offline with a counter that must read 0 network
   attempts, settles on chain with the transaction link, then runs five
   attacks against the settled slip, each rejected by a named rule.
2. Read the proof table in [README.md](README.md) and open any transaction
   in the explorer.
3. Run the read-only check: `cd app && npm install && node scripts/judge-verify.mjs`

## Proven on testnet

- Two physical phones, 27 Dec 2026: passenger phone showed the QR, gate
  phone in airplane mode scanned it with the camera, offline verification
  returned ACCEPT with 0 internet calls while checking, a second scan of
  the same QR returned REJECT as a duplicate, and the queued slip settled
  after signal returned. Pass 24, 0.5 USDC, gate 101, ledger 6462608,
  tx https://stellar.expert/explorer/testnet/tx/d108463d968aa1594f3fcc61f1bfa236d4e7109b42f432f15b41af66b42002fd
  Record: [docs/two-phone-proof.md](docs/two-phone-proof.md), screenshots
  and gate screen recording:
  https://drive.google.com/drive/folders/1UmloC5ogogr83MMZD_5mr8Jwj9RoHy-g
- Outside operator run, 21 Dec 2026: Maskur ran the written guide himself
  on desktop with two browser profiles and paste slip code. Pass 8, offline
  ACCEPT with 0 internet calls, duplicate REJECT, settle 0.5 USDC at
  gate 101,
  tx https://stellar.expert/explorer/testnet/tx/e4631437518586db2e1477a3d2a99647a36c1b7a01f461857d2b5f9387a26ccc
  Record: [docs/outside-tester.md](docs/outside-tester.md)
- Refund path, pass 19, a short lived four minute proof pass: locked 2 USDC, settled one 0.50 USDC slip,
  refunded the remaining 1.50 USDC after expiry, and settlement from the
  closed pass was rejected. Refund
  tx https://stellar.expert/explorer/testnet/tx/eb470113f84fa78b8cd7deee423d122fd713aad22c5e5e97d51c66af5578fc93
  Record: [docs/refund-proof.json](docs/refund-proof.json)
- Multi-gate race, measured locally with real signed slips: 5 offline gates accepted 20 slips worth 10.00 USDC from a pass locked and capped at 5.00, local replay rejected at every gate, 5.00 collectible and 5.00 uncollectible in settlement order. Rerun `node app/scripts/multi-gate-race.mjs`. Record: [docs/multi-gate-race.md](docs/multi-gate-race.md). The Pilot stop in the demo is the operator risk calculator for the same bound.
- Offline benchmark and fuzzing: 2,000 slips signed, decoded and verified locally with 0 network calls (`node app/scripts/benchmark.mjs`); 500 corrupted slip codes in the app suite, all rejected. Architecture and CAP-84 notes: [docs/architecture.md](docs/architecture.md)
- Pasar Boja pilot kit: three shadow mornings 07.00 to 09.00 beside cash, written loss tolerance, dead-phone backup drill and queue timing. Ready, not agreed: [docs/pilot-kit-pasar-boja.md](docs/pilot-kit-pasar-boja.md)
- Venue operator feedback, 27 Dec 2026: Sugeng Rahayu, parking attendant
  in front of Pasar Boja market, Kendal, tried FareLine. Signal drops when
  crowded, worst queue 07.00 to 09.00, buttons must stay easy, and a dead
  gate phone needs a clear answer. Qualitative feedback from one operator,
  not a customer, pilot, or partnership. No photo is published.
  Record: [docs/venue-operator.md](docs/venue-operator.md)

## Contracts and tests

- Fare vault (Circle testnet USDC):
  CBXUPACZYFMW4UFAOV6B6D4KQFXNT3SOVGMSHTLBNVE3ITS4H53ZPLQT
- Merchant contract behind the W payout addresses:
  CA6BYLRJGOGGWWKSUZIJGZG33ZV3HC35WRL3CWU24LBD6THVEZLVV5CS
- Gate 101 settle: 1bd791c34a74f2470039fbd38a6c7a57bb266a6c9a216e46495cbbdcb2bd8fdb
- Gate 102 settle: 3618331a1ee6f397828b7777fd2d5b602d5229b95315ecf73d5119a57922bdcf
- App tests: 38 passing, `cd app && npm test`
- Contract tests: 23 passing, `cargo test` at the repo root
- Run the demo locally: `cd app && npm install && npm run dev`

## Honest limits

The guarantee is locked funds plus caps, not offline magic. Two gates that
never talk can both accept valid slips; first settlements win until the
locked total cap is reached. Absolute offline double-spend prevention is
not claimed. This is a testnet demonstration, not a live-money or
production transit deployment. Full limits: [docs/limits.md](docs/limits.md)
