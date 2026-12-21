# FareLine hackathon tracker

Contest: Stellar Hacks Full Orbit on DoraHacks.
Deadline: 29 Dec 2026 20:00 UTC, 30 Dec 2026 03:00 WIB.
Criteria: Working product 30, Innovation 25, Market fit 25, Code quality 20.
Rules consequences: judges clone, build and run the project and check it on
chain; an unconfirmed claim counts as not done; a tie goes to the higher
Working product score; public repository required; testnet or mainnet
contract ID or transaction hash required; run instructions or a live link
required; video optional; only submission-period work counts; the
repository at the deadline is judged; one prize per project. Every feature
is valued per criterion in the README feature table, not added for count.
Prize pool: 10,000 dollars in XLM across the top 10 projects.

## Phases

- [x] Kickoff and rules read from the official contest pages
- [x] Field research and concept pivot to the fare vertical
- [x] Tech spike: Soroban toolchain, muxed contract address payout, testnet RPC
- [x] Market check and MVP scope: passenger, gate, operator, limits
- [x] Brand and visual direction: transit signage, route line, ticket stub
- [x] Contracts: fare vault and merchant account, 21 tests with attack cases
- [x] Testnet deployment with seeded routes, gates and proof settlements
- [x] Frontend: three roles plus limits, offline mode, QR slips, reconciliation
- [x] App logic tests: 23 tests (slip, seeded property, records, keystore, network counter)
- [x] End-to-end demo path with fresh accounts
- [x] Browser QA at 390px and desktop with screenshots
- [x] Live demo deployed outside GitHub on Cloudflare Workers
- [x] README proof table and judging highlights
- [x] Demo video with narration: video/fareline-demo.mp4, 1920x1080, 66 seconds, frame QA passed
- [x] Public repository push: github.com/andiPangeranm142/fareline
- [x] Submission form checked live: Logo, Name, Vision, Description, Telegram primary contact, Backup contact; no lock warning shown, no explicit edit promise
- [x] Submission sent 20 Dec 2026, BUIDL 55670 under review, edit verified
- [x] One-screen judge trial, offline network-attempt counter, gate must-settle-by clock, deployed live

## Proof anchors

- Live demo: https://fareline.andipangeranm142.workers.dev
- Vault (Circle testnet USDC): CBXUPACZYFMW4UFAOV6B6D4KQFXNT3SOVGMSHTLBNVE3ITS4H53ZPLQT
- Merchant: CA6BYLRJGOGGWWKSUZIJGZG33ZV3HC35WRL3CWU24LBD6THVEZLVV5CS
- Token: Circle testnet USDC SAC CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA, issuer GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5
- Settlement gate 101: 1bd791c34a74f2470039fbd38a6c7a57bb266a6c9a216e46495cbbdcb2bd8fdb
- Settlement gate 102: 3618331a1ee6f397828b7777fd2d5b602d5229b95315ecf73d5119a57922bdcf
- Historical XLM deployment archived in docs/proof-xlm.json
- [x] Attack tour, receipt trail, shift CSV, sync freshness, event pass, PIN keystore, live invariant (built and QA passed locally, deploy pending)
- [x] Demo switched to Circle testnet USDC vault: route 2 Airport Express 2.00 USDC registered (tx 8483c4403116853e9af38100fcfcf8b9978baade64ff3f33ef178c29512b1776), passenger trustline plus DEX swap of 10 test XLM for at least 6 USDC before locking, honest error on swap failure (built locally, deploy pending)
