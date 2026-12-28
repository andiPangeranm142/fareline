# FareLine limits and threat model

Offline double-spend across two gates that never talk to each other cannot
be prevented by cryptography alone. A slip is data. Data can be shown to two
validators. Any product claiming full offline prevention is hiding the risk
in hardware assumptions, online checks, or fine print. FareLine prices the
risk with locked funds and hard caps, and enforces the bound on chain.

## Guarantee

For any pass, total settled fares can never exceed the smaller of the locked
balance and the total cap the passenger registered. Every settled slip has a
valid device signature, the exact registered route fare, the right zone and
gate, an expiry inside the pass expiry, and a nonce that has never settled
before. Payouts can only reach the gate payout registered on chain.

## Attack table

| Attack | Result | Loss bearer |
|---|---|---|
| Same slip twice at one gate | Local nonce registry rejects before any network | Nobody |
| Same slip settled twice | Vault nullifier rejects the second settlement | Nobody |
| Tampered fare, route, zone, gate, nonce, expiry | Signature breaks, gate and vault reject | Nobody |
| Forged slip without device key | Signature check fails at gate and vault | Nobody |
| Stolen device key | Slips sign until per-slip cap, total cap, locked balance or pass expiry stops them | Passenger, bounded by chosen caps |
| Passenger races many offline gates | All slips look valid locally. First settlements win until the locked total cap is reached | Operator, only beyond the locked cap it honoured |
| Gate stays offline past the 7 day settlement grace | Vault refuses late settlement | Operator |
| Passenger refunds after pass expiry while a gate still holds unsettled slips | Refund closes the pass, so late settlement inside the grace window is rejected with PassClosed. Proven by contract test and the pass 19 refund proof | Operator. Mitigation: settle before pass expiry; the gate queue clock warns |
| One poison slip in a gate queue | Vault batch is atomic and rejects whole, consuming no nullifiers. The gate preflights chunks of at most 32 by simulation, quarantines the bad slip with its vault reason, and settles the rest | Nobody, once the gate preflights |
| Pass left untouched beyond persistent TTL | New testnet entries start at 120,960 ledgers (about 7 days); writes extend to 500,000 only below the 100,000 threshold. A fresh 7 day pass plus grace needs the TTL keeper (`app/scripts/ttl-keeper.mjs`), measured live on pass 24 and archived pass 1 | Operator and passenger if keeper is not run; archived entries need restore |
| Operator admin key compromised | Admin can pause new passes only. Settlement and refund stay open, fares and payouts immutable | Nobody loses locked funds |
| Gate owner key compromised | Payout cannot move. New gate id required for a new payout | Nobody |
| Route creator key compromised | Fare cannot change. Route can be deactivated, which stops future settlement of its slips | Operator must watch route state; deactivation is visible on chain |
| Closed or refunded pass at a gate | Synced registry carries the closed flag and the gate rejects offline. A gate that synced before the refund accepts until it re-syncs; stale registries are flagged after 15 minutes | Operator, only inside the stale sync window |
| Route deactivated after slips were signed | Synced active flag rejects offline; the vault rejects on chain either way | Nobody once the gate has synced |
| Attendee device key shared or stolen | Operator-funded event pass caps and short expiry bound the spend; unspent funds refund to the organizer | Organizer, up to issued caps |
| PIN-encrypted keys copied | PBKDF2 plus AES-GCM slows guessing, but a short PIN can be brute forced offline. It stops casual access only | Passenger, up to pass caps; testnet demo only |

## Operator risk controls

- Back up the organizer key before issuing event passes. In the demo it
  lives only in one browser profile with no restore flow; clearing site
  data or losing the device loses the only key that can refund unspent
  funds after expiry. Keep that profile until every issued pass has
  expired and been refunded.
- Keep total caps close to a few days of fares per passenger.
- Keep pass expiry short for event passes, longer for commuter passes.
- Export the encrypted gate queue backup at shift end and after busy
  periods. Passphrase backup uses PBKDF2 plus AES-GCM with checksum
  verification; plain export remains available, labelled unencrypted, for
  compatibility. Importing on a replacement gate validates every slip and
  skips duplicates, so recovery cannot pay a slip twice; the vault
  nullifier is the final guard. Treat file plus passphrase like cash in
  transit: whoever holds both can submit settlement, but funds can only
  reach the registered gate payout.
- Sync gate registries and settle batches daily. Settlement also refreshes
  the settled total gates use for the offline cap check. The gate shows its
  sync age and warns when the registry is older than 15 minutes, because
  closed passes, route deactivation and settled totals only reach the gate
  at sync time.
- Price the residual race risk into the fare, the same way transit agencies
  price fare evasion today. The bound is known in advance, which is the
  point.

## What is not claimed

- No mainnet deployment and no real funds. The demo locks Circle testnet
  USDC, which has no value. Test XLM only pays fees and funds the DEX swap
  that buys the testnet USDC before a pass opens; if that swap fails the
  app stops with an honest error and never falls back to locking XLM.
- The earlier testnet XLM deployment is historical and archived in
  proof-xlm.json. A mainnet deployment would use the mainnet USDC SAC and
  is untested with real value.
- No passkey onboarding in this build. Demo accounts are browser generated
  testnet accounts, labelled as such in the app.
- No hardware secure element. A stolen unlocked device key is bounded by
  caps, not prevented.
- Route and gate names are display data in the app. Fares, zones, payouts
  and mux ids are the on-chain facts.

## Bounded risk envelope

Per pass, settled value is at most min(locked, total cap). If offline
gates accept total value A from one pass, the amount that cannot settle
is at most A minus min(locked, total cap). A stolen device key spends at
most the total cap. The operator chooses the envelope when it honours a
cap and an expiry; nothing outside that envelope can be lost to the
offline race.
