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
| Operator admin key compromised | Admin can pause new passes only. Settlement and refund stay open, fares and payouts immutable | Nobody loses locked funds |
| Gate owner key compromised | Payout cannot move. New gate id required for a new payout | Nobody |
| Route creator key compromised | Fare cannot change. Route can be deactivated, which stops future settlement of its slips | Operator must watch route state; deactivation is visible on chain |

## Operator risk controls

- Keep total caps close to a few days of fares per passenger.
- Keep pass expiry short for event passes, longer for commuter passes.
- Sync gate registries and settle batches daily. Settlement also refreshes
  the settled total gates use for the offline cap check.
- Price the residual race risk into the fare, the same way transit agencies
  price fare evasion today. The bound is known in advance, which is the
  point.

## What is not claimed

- No mainnet deployment and no real funds. The demo is testnet XLM.
- No stablecoin balance in the demo. The vault is token agnostic through
  SEP-41, and the constructor token is the only change for a stablecoin SAC.
- No passkey onboarding in this build. Demo accounts are browser generated
  testnet accounts, labelled as such in the app.
- No hardware secure element. A stolen unlocked device key is bounded by
  caps, not prevented.
- Route and gate names are display data in the app. Fares, zones, payouts
  and mux ids are the on-chain facts.
