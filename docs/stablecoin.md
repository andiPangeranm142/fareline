# Stablecoin proof: fares in Circle testnet USDC

FareLine fares are priced in dollars in the real world, so the live demo
locks a stablecoin, not testnet XLM. This is the same vault wasm as the
historical XLM deployment (`6404b37b...`, archived in proof-xlm.json),
with one constructor
difference: the token is the Circle testnet USDC Stellar Asset Contract
`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`
(issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`).

The USDC was obtained the honest testnet way, with no mock token and no
self-minting: a trustline, then a path payment that bought 20 testnet USDC
with Friendbot XLM on the Stellar DEX testnet order book. Testnet USDC has
no real value; the point is that the asset, issuer and SAC are Circle's
real testnet deployment, exactly what a mainnet deployment would swap for
the mainnet USDC SAC.

## What ran on chain

| Step | Evidence |
|---|---|
| USDC trustline | tx `fbf0ec04a97bd2831f3ae4652b4d5e332329f4ef132cfe3a0d6b4193d7bd4422` |
| Bought 20 USDC on SDEX | tx `2b92d941f1d14e2f15fa49a6cb768b2764a68080773aaa2bbaca96581f7ee5ff` |
| Merchant contract (USDC) | `CA6BYLRJGOGGWWKSUZIJGZG33ZV3HC35WRL3CWU24LBD6THVEZLVV5CS`, deploy tx `d6063a69835fab053720d854f3ea0e5234fc157f991085e71f4029aac625e198` |
| Fare vault (USDC) | `CBXUPACZYFMW4UFAOV6B6D4KQFXNT3SOVGMSHTLBNVE3ITS4H53ZPLQT`, deploy tx `5d22f5f705956b776c0beff585589f43cf39a67413b46b19ab70775335cefa02` |
| Routes registered | City Loop 0.50 USDC zone 1, Airport Express 2.00 USDC zone 2 (tx `8483c4403116853e9af38100fcfcf8b9978baade64ff3f33ef178c29512b1776`), Stadium Shuttle 1.25 USDC zone 3 |
| Gates registered | Gate 101 payout `WA6BYLRJGOGGWWKSUZIJGZG33ZV3HC35WRL3CWU24LBD6THVEZLVUAAAAAAAAAAAMUYAG`, gate 102 mux id 102 |
| Passenger locked 5 USDC, pass 1 | tx `fe342f46e4add25364453e8297029064a31e85b747e9598abcb9e3a584ee5f33` |
| Two 0.50 USDC slips settled to gate 101 W address | tx `1bd791c34a74f2470039fbd38a6c7a57bb266a6c9a216e46495cbbdcb2bd8fdb`, total 1.00 USDC |
| 1.25 USDC slip settled to gate 102 W address | tx `3618331a1ee6f397828b7777fd2d5b602d5229b95315ecf73d5119a57922bdcf` |
| Replay rejected | Nullifier error on simulation after settlement |
| Merchant balance | 2.25 USDC (22500000 stroops) |

Machine readable record: [stablecoin-proof.json](stablecoin-proof.json).
The demo app points at this deployment: before a pass opens, the passenger
account gets a USDC trustline if needed and swaps 10 test XLM for at least
6 USDC by path payment on the Stellar DEX. If the swap fails, the app
stops with an honest error; there is no XLM fallback. Test XLM only pays
fees and funds the swap.
Rerun the proof yourself: `node app/scripts/stablecoin-proof.mjs` (fresh
accounts, fresh deployment, refuses to overwrite the recorded proof
without `--force`). Route 2 registration: `node
app/scripts/register-route2-usdc.mjs` (idempotent).

## Honest limits

- The judge path now includes a trustline and a DEX swap before locking.
  Both run automatically in one click, but they depend on testnet DEX
  liquidity for Circle testnet USDC. If the swap cannot fill at least
  6 USDC for 10 test XLM, the app reports the failure and opens no pass.
- Testnet USDC is not money. No mainnet balance is claimed anywhere.
