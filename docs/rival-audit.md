# FareLine rival audit: Stellar Hacks Full Orbit

Field checked: 20 December 2026. FareLine evidence notes updated
28 December 2026. Public sources only. No login was used for this audit.

## Scope and honesty note

The official contest page lists an open theme, a public repository, a
project that runs on Stellar testnet or mainnet with contract IDs or
transaction hashes, and clear run instructions. Judging is Working product
30, Innovation 25, Market fit 25, and Code quality 20. Anything judges
cannot confirm counts as not done, and a tie goes to the higher Working
product score. Source: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail

The full DoraHacks build list is not readable from the public page checked
for this project, and the field was already counted in the hundreds of
builds during the submission window. This audit therefore covers the
strongest publicly readable offline, agent, and payment rivals found on
the web and in public repositories. It is not a census of every entry.
Scores below are strict internal estimates from public evidence, using one
standard for every project including FareLine. They are not judge scores,
not a ranking guarantee, and not proof that every rival demo was rerun
end to end for this audit. Where a project existed before the hackathon,
only the work it separates as Full Orbit work should count, and that
separation is itself a risk judges may test.

## Score table, one standard

| Project | Working /30 | Innovation /25 | Market /25 | Code /20 | Estimated total /100 |
|---|---:|---:|---:|---:|---:|
| Titian | 25 to 28 | 20 to 23 | 20 to 24 | 16 to 19 | 81 to 94 |
| NoSignal Pay | 25 to 28 | 20 to 23 | 20 to 23 | 15 to 18 | 80 to 92 |
| Veil | 26 to 29 | 17 to 21 | 19 to 23 | 16 to 19 | 78 to 92 |
| Tillfront | 24 to 28 | 18 to 21 | 20 to 24 | 15 to 18 | 77 to 91 |
| FareLine | 24 to 27 | 18 to 22 | 18 to 22 | 15 to 18 | 79 to 84 strict point range |
| Stellar Policy Pay | 24 to 27 | 16 to 19 | 18 to 21 | 15 to 18 | 73 to 85 |
| OrbitGuard | 23 to 26 | 15 to 18 | 17 to 20 | 14 to 17 | 69 to 81 |
| Tollbooth 402 | 22 to 25 | 16 to 19 | 15 to 18 | 13 to 16 | 66 to 78 |

FareLine range arithmetic is wider than the strict point range because the
four criteria move together in practice: if judges cannot run the gate
flow, Working and Market fall together; if they run it cleanly and accept
the fare vertical, Innovation and Market rise together. The strict point
range is the planning number. The biggest FareLine holes against this
field are no venue operator in live operations or real passenger evidence yet (one real outside operator/user run on desktop exists, docs/outside-tester.md), two physical phone proof added 27 Dec 2026 (docs/two-phone-proof.md), and no passkey onboarding. The strongest FareLine
assets are a complete passenger, gate, and operator flow, on chain fare
rules, batch settlement, muxed gate payout, runnable attack checks, and
honest limits.

## Direct offline rival: NoSignal Pay

Public evidence: https://github.com/boothlord/nosignal-pay

NoSignal Pay is the closest rival. A buyer opens a per vendor tab online,
locks a test stablecoin deposit in a one way payment channel on Soroban,
then signs cumulative totals offline as QR codes. The vendor phone checks
the tab, payee, closing state, ed25519 signature, rising total, and
deposit bound with no network, then settles the latest total in one
transaction when signal returns. The public package includes a live two
role app, a one screen trial with a simulated no signal mode and a network
request counter, replay and overspend refusal in that trial, a terminal
demo, 51 unit and property tests, on chain proof links, screenshots, a
2 minute 27 second demo video, PIN encrypted device storage, and an Aid
Mode where a funder opens a tab for another person through a spending
card QR. It states its limits plainly: one tab pays one vendor, the vendor
must reconnect inside the refund window, the demo token can be minted by
anyone by design, and the channel contract is unaudited.

Why it scores high:

- Working product: judges can try buyer and vendor on one screen, watch
  zero network requests in simulated offline mode, attack the slip, then
  settle on testnet. That is a shorter judge path than two devices.
- Innovation: the cumulative total turns many offline purchases into one
  settlement and makes replay of an older total worthless to that vendor.
  The offline byte construction around an existing channel contract is a
  real technical twist, and the project credits the unmodified contract.
- Market fit: vendors at events and on transport, rural buyers, and aid
  programs are named with a clear merchant risk story. Aid Mode widens the
  story without new contract code.
- Code quality: property tests check that accepted prices never exceed
  the deposit and sum to the settleable amount. That is exactly the kind
  of invariant judges trust.

Where FareLine differs, in product terms rather than feature count:

- NoSignal Pay is a general per vendor tab. FareLine is a fare pass for a
  network of gates. One locked pass can be presented at different gates
  because route fare, zone, gate identity, pass expiry, per slip cap, and
  total cap are registered rules the vault enforces at settlement.
- NoSignal Pay removes cross vendor ambiguity by tying capital to one
  vendor. FareLine accepts a different trade: gates that never talk to
  each other can both accept valid slips, first settlements win until the
  locked total cap is reached, and the operator loss bound is explicit.
  FareLine must never claim stronger offline prevention than that.
- NoSignal Pay settles a cumulative total to the vendor. FareLine settles
  a batch of individual fare slips and pays each gate through its muxed
  contract payout address, so transfer events and vault totals support
  per gate and per route reconciliation. That matches how an operator
  closes a shift.
- NoSignal Pay prices any amount the buyer signs inside the tab.
  FareLine refuses repricing: an offline slip cannot settle above the
  immutable registered route fare, and a price change needs a new route.

Honest gap: NoSignal Pay currently presents the cleaner stablecoin story
and the easier one screen trial. FareLine answers with vertical rules and
operator books, not with a claim that general offline payment is solved
better.

## Offline pattern ceiling: Outpost

Public evidence: https://outpost.cash/ and
https://outpost.cash/docs/at-a-glance

Outpost is not scored above because this audit did not confirm it as a
Full Orbit entry, and its public material describes a broader protocol
that appears to predate or extend beyond a single hackathon build. It is
still the pattern ceiling for offline Stellar payments: personal vaults,
spending pockets, station witnesses that vouch over local links, hardware
pocket signing by a phone security chip, QR, NFC, Bluetooth, local Wi-Fi,
and 2G relay paths, with settlement on Stellar when any device reconnects.
It also says plainly that it runs on testnet and is pre launch for real
money.

Lesson for FareLine: do not compete on breadth of transports or witness
topologies. A fare gate already has a known validator, a fixed price, and
a shift end settlement habit. FareLine wins attention by being narrower
and enforceable, not by imitating a general offline protocol.

## Payment rivals that set the market bar

### Titian

Public evidence: https://github.com/PugarHuda/titian

Titian is a peer to peer USDC anchor. Sellers lock USDC in a Soroban
escrow, buyers pay by bank transfer or PayPal, a zkTLS attestation proves
the transfer, and the contract verifies the claim on chain before release.
The public package includes a live app, a judge mode that runs attacks and
settlement with transaction links, SEP anchor surfaces, a stats page that
checks escrow backing live, disputes with a staked jury, and contract
tests that verify real attestor proofs. This is the strongest market story
in the readable field because the buyer uses a bank app they already have
and the contract, not a screenshot, decides whether payment happened.

Pattern to adapt legally: a judge mode with named attack refusals, a live
invariant page, and proof that uses a real external artifact. FareLine
already has attack checks and reconciliation. The adaptation is present
them as one timed judge path with the invariant stated in operator
language: settled fares can never exceed locked funds and caps, and every
settled slip names its gate.

### Tillfront

Public evidence: https://github.com/Prie2st/tillfront

Tillfront is a merchant point of sale: QR payment in USDC, passkey
signing with sponsored fees, cross chain deposit through CCTP, idle
balance yield through Blend, and a cash advance repaid from a share of
future sales. It includes staff terminal pairing, receipts, local currency
display, CSV books, an indexer beyond the RPC event window, contract IDs,
and transaction proof. Its strength is a complete merchant day, not one
payment trick.

Pattern to adapt legally: operator day completeness. For FareLine that
means shift start registry sync, gate queue state, shift end batch
settlement, per gate totals, and an export an operator can file. Do not
add yield, lending, or cross chain deposit. Those belong to a till, not a
fare gate, and would dilute the vertical.

## Agent payment rivals that set the policy bar

### Veil

Public evidence: https://github.com/Miracle656/veil

Veil is a passkey smart wallet with a large pre hackathon foundation,
separated in its README from Full Orbit work. The Full Orbit layer adds a
price guard, cross chain deposit, fee sponsored v2 wallet actions, paid
API in another dollar asset, agent wallet limits over x402, a yield
router, and perps. Its Working score can be very high because the wallet
already runs on web, Android, and mainnet contracts. Its Innovation score
is capped by the same fact: judges must separate old foundation from new
work, and several additions follow official idea prompts.

Pattern to adapt legally: honest separation of what is new, what is
reused, and what is not done, plus a try it path for every claim.
FareLine should keep its proof table and limits in that style and never
borrow wallet breadth it does not have.

### Stellar Policy Pay

Public evidence: https://github.com/Stellar-Policy-Pay/frontend

Stellar Policy Pay gives each software agent a USDC vault with recipient
and budget limits, a written mandate, review of purchase intent, and a
Stellar receipt. The Full Orbit build adds passkey registration, fee
sponsored vault actions, Telegram pairing, a public request explorer, and
CCTP funding views. It is strong on operator control and traceability. Its
risk is dependence on hosted services and an external review layer, plus a
pre existing foundation judges must discount correctly.

Pattern to adapt legally: a public receipt trail from decision to chain.
FareLine equivalent is slip to gate verdict to batch transaction to muxed
payout to operator total, with each step linkable. No external reviewer is
needed because fare rules are deterministic.

### OrbitGuard

Public evidence: https://github.com/boowenchen/stellar-orbitguard

OrbitGuard is an on chain spending policy vault for agents: per
transaction and daily caps, merchant allowlist, kill switch, escrow,
x402 payment guard, MCP server, and a zero backend control plane that
reads live testnet state and simulates attack rejections in the browser.
It has contract proof, a short video, CI, and honest status notes. Its
ceiling is market saturation: agent spending limits are a crowded Full
Orbit direction, and the demo merchant payload is sample data after real
settlement verification.

Pattern to adapt legally: live simulation of refusal before any funds
move. FareLine gate checks already name each refusal offline. The
adaptation is make the refusal reason and the exact rule that fired the
headline of the gate screen, in plain operator words.

### Tollbooth 402

Public evidence: https://github.com/xieyangbaba-lab/tollbooth-402

Tollbooth 402 lets agents discover paid APIs and pay through both MPP and
x402, with a self hosted fee sponsoring facilitator, spend controls, a
live explorer, and verified settlement hashes for both protocols. Its
engineering note on SDK version conflict is credible and specific. Its
ceiling is market fit: forensic API payment is a developer niche, and dual
protocol support can read as integration breadth rather than a user
outcome.

Pattern to adapt legally: name the hard integration fact and prove it.
For FareLine that fact is muxed contract payout per gate inside a real
fare settlement, plus the same canonical slip message verified offline by
the gate and on chain by the vault.

## Legal adaptation list for FareLine

Adapt patterns, not code, copy, names, screens, or assets. Rival licenses
do not make imitation wise in a judged contest, and originality is scored
against what already exists. Each item below is a FareLine native
implementation direction, ordered by expected judging value.

1. One screen judge trial with a network counter. Working product is the
   tie breaker. A single page that shows passenger and gate side by side,
   cuts network in the app, counts requests during offline verification,
   and then settles, removes the two device friction NoSignal Pay already
   removed. Keep the full three role flow for depth.
2. Must settle by clock on the gate queue. NoSignal Pay tells the vendor
   the latest reconnect time. FareLine equivalent: every queued slip shows
   presentation expiry and the vault settlement grace deadline, with the
   oldest queued slip driving a shift warning. This is operator risk
   language, not a copied feature.
3. Property style invariant proof in the README and tests. State and test
   that settled total never exceeds the smaller of locked balance and
   total cap, that no nonce settles twice, and that a failed batch
   consumes no nullifiers. FareLine contract tests already cover attack
   cases; present the invariant first, test names second.
4. Operator funded event pass, as the fare native cousin of aid tabs. An
   organizer locks funds and issues short lived passes for a venue series,
   with route and gate rules fixed by the vault. This widens market fit
   inside the vertical instead of chasing general aid payments.
5. Stablecoin balance proof: done with Circle testnet USDC, see README. The vault already
   takes a SEP-41 token address at deployment. A real testnet stablecoin
   lock and settlement would close the clearest proof gap against
   NoSignal Pay and Tillfront. If no balance can be obtained, keep saying
   so plainly and do not simulate one.
6. Two physical phone evidence: done 27 December 2026, docs/two-phone-proof.md. A short unedited clip or dated screenshots
   of passenger phone, gate phone in airplane mode, accept verdict, replay
   refusal, and settlement after reconnect would answer the exact doubt a
   skeptical judge has. Simulated offline mode must be labelled simulated.
7. Receipt trail per slip: done in the Operator view with CSV export. One view from slip fields to gate checks to
   batch transaction to muxed payout address to operator total. Policy Pay
   and Titian show that traceability reads as trust.
8. Freshness indicator for gate sync: done, with a stale warning. Show when the pass registry was last
   synced and what settled total the gate used for its offline cap check.
   This turns the residual race bound into a managed operator control.
9. Passkey only as roadmap until it runs. Veil, Tillfront, and Policy Pay
   make passkey feel expected. FareLine should not claim it early. A
   device key with caps is the current honest design, and limits already
   state the stolen device bound.

Do not adapt: per vendor tabs, cumulative totals, station witnesses,
hardware pocket claims, agent policy vaults, MCP surfaces, yield on idle
fare balances, or cross chain funding. Each either belongs to a rival
identity or pulls FareLine out of the fare vertical where its rules are
strongest.

## Differentiation statement, original wording for submission use

FareLine is not a general offline wallet. It is a fare pass with rules a
vault can enforce: fixed route price, zone, gate identity, pass expiry,
and hard caps are checked by the gate with no signal and checked again on
chain at batch settlement. Each gate is paid through its own muxed
contract address, so an operator can close the shift by gate and route
from chain records. The offline risk is bounded by locked funds and caps,
stated plainly, and demonstrated with runnable tamper and replay attacks.

## What would change this audit

- A readable DoraHacks build list, or a rival repository that enters the
  fare vertical directly.
- A live venue pilot, real passengers, or mainnet operation. Stablecoin,
  two phone, and named operator evidence already exist and are linked above.
- NoSignal Pay adding multi vendor passes, or FareLine adding a one screen
  trial. Either move changes the direct comparison.
- Any rival separating pre hackathon foundation from new work less clearly
  than its README claims. Judges score only submission period work.

## Sources

- Official contest page: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail
- NoSignal Pay: https://github.com/boothlord/nosignal-pay
- Outpost: https://outpost.cash/
- Outpost protocol summary: https://outpost.cash/docs/at-a-glance
- Titian: https://github.com/PugarHuda/titian
- Tillfront: https://github.com/Prie2st/tillfront
- Veil: https://github.com/Miracle656/veil
- Stellar Policy Pay frontend: https://github.com/Stellar-Policy-Pay/frontend
- OrbitGuard: https://github.com/boowenchen/stellar-orbitguard
- Tollbooth 402: https://github.com/xieyangbaba-lab/tollbooth-402
- FareLine live demo: https://fareline.pages.dev
