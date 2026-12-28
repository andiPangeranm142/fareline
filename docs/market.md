# FareLine market notes and operator pilot plan

Status, stated first so nothing below reads as traction: FareLine has one real outside operator/user run (Maskur, desktop two browser profiles, docs/outside-tester.md), one two-physical-phone airplane-mode run (Andi as passenger, Ajeng as gate, Pass 24, docs/two-phone-proof.md) and one venue operator conversation (Sugeng Rahayu, parking attendant at Pasar Boja, Kendal, who tried FareLine on 27 December 2026, docs/venue-operator.md), but no customer, no signed pilot, no venue operator in live operations and no real passengers yet. The working product
is a Stellar testnet demo. This document is the plan for earning the first
operator pilot, with every price and target labelled as an assumption or a
pilot target, not a result.

## Problem

Fare collection fails exactly where crowds gather: stadium gates, tunnels,
underground stations, rural bus routes and festival entrances. Card
terminals need signal or accept chargeback risk. Cash slows boarding and
leaks. QR payment apps need the passenger phone online at the worst moment.

## Beachhead

Event and stadium gates first. Fares are fixed, gates are known, passes are
short lived, and the operator feels the pain in one evening. A short pass
expiry also makes the offline risk bound smallest where the product starts.
Campus shuttles and rural routes are the two expansion paths below because
they share the same shape: fixed fares, known stops, repeated riders.
General commuter transit comes after, with longer passes and zone pricing
on the same contracts.

## Why the fare vertical wins against general offline payments

General offline payment tools must accept any amount to any merchant, so
caps are guesswork and reconciliation is a spreadsheet. A fare network
knows its prices in advance. Fixed route fares, zones, gate identity and
pass expiry become enforceable rules in the vault, and muxed payout
addresses make per-gate reconciliation match how operators already close
their books.

## Three concrete pilot paths

Each path starts in shadow mode: FareLine runs beside the existing cash or
QR collection, never replacing it on day one. The operator risks staff
time, not the gate.

### 1. Stadium or event gate

- Setup: 2 to 4 entry gates at one venue, one fixed event fare, passes
  that expire at the end of the event day, low total caps per pass.
- Why it fits: signal collapses when a crowd arrives at once, which is
  exactly when boarding speed decides whether queues clear. Short pass
  expiry keeps the offline race bound at its smallest.
- First conversation: the venue operations manager who owns gate staffing
  and cash handling for one event series. The ask is one event, two gates,
  shadow mode, with cash lanes untouched.
- Deciding metric: seconds per passenger at the gate against the cash lane
  next to it, measured on the same evening.

### 2. Campus shuttle

- Setup: one shuttle loop, 3 to 6 stops treated as gates, one flat fare or
  two zones, weekly passes for students, gate registry sync at the depot
  each morning, settlement each evening.
- Why it fits: riders repeat daily, so pass setup cost is paid once and
  boarding speed compounds. The transport office already counts riders per
  stop, which maps directly onto per-gate muxed reconciliation.
- First conversation: the campus transport office, with a one loop pilot
  that replaces nothing until the counts match their manual tally.
- Deciding metric: reconciliation match between vault totals per stop and
  the manual rider count, plus repeat pass usage across the two weeks.

### 3. Rural route

- Setup: one route with a driver held phone as the gate, zone fares by
  distance band, passes valid for a week, sync and settlement whenever the
  vehicle reaches coverage, at least daily at the depot.
- Why it fits: coverage gaps are the normal state, not the exception, and
  cash handling on a rural route is slow and hard to audit. The locked cap
  bounds what a lost or stolen device key can spend between syncs.
- First conversation: the route operator or cooperative that already
  reconciles driver cash by hand. The ask is one vehicle, one route.
- Deciding metric: share of fares settled without driver cash handling,
  and zero settlement losses beyond the locked caps.

## The two week pilot

Assumption: the pilot itself is free for the operator except staff time.
That is a pricing assumption to validate, not an offer already made to
anyone.

| Days | Step | Operator provides | FareLine provides |
|---|---|---|---|
| 1 to 2 | Scope freeze: pick gates or stops, fixed fares, pass expiry, caps, fallback lane | One named contact, fare table, gate list | Route and gate registration plan, risk bound in writing |
| 3 to 4 | Setup: register routes and gates, set muxed payouts, train gate staff on sync, accept, settle | Staff for one training session, existing phones or validators | Gate app setup, printed one page gate procedure |
| 5 to 7 | Shadow mode: FareLine accepts slips beside cash or QR, daily settlement, daily reconciliation check | Normal operations, manual counts for comparison | Daily per-gate totals, incident log |
| 8 to 11 | Limited live: one lane or one vehicle takes FareLine as the primary fare, fallback stays open | Permission for one lane, feedback from gate staff | On site or on call support during operating hours |
| 12 to 14 | Review: compare metrics against the targets below, decide continue, adjust caps and fares, or stop | Decision maker at the review | Written pilot report with raw numbers, including failures |

Stop rule, agreed before day 1: if settlement losses beyond locked caps
occur, or gate throughput is slower than the existing lane after shadow
mode, the pilot pauses and cash or QR stays primary. The operator can end
the pilot at any point and passenger refunds after pass expiry stay open
in the vault regardless.

## Pricing assumptions

Assumption, stated so it can be challenged: FareLine charges the operator
a flat platform fee per active gate per month plus a small settlement fee
per batch, not per slip, because batching is where the chain cost already
sits.

| Scenario (assumption) | Gates | Passes per month (assumption) | Platform fee at 100 dollars per gate per month (assumption) |
|---|---|---|---|
| Campus shuttle loop | 5 stops | 8,000 | 500 dollars |
| Mid size venue | 20 gates | 30,000 | 2,000 dollars |
| Rural route fleet | 10 vehicles | 12,000 | 1,000 dollars |

The comparison the pilot must test is against costs the operator already
carries: cash handling and leakage, terminal rental, failed payments and
manual reconciliation time. No savings percentage is claimed here because
none has been measured. The pilot review prices the fee against the
operator's own numbers from the shadow period, and if the fee does not
clear that bar, the pricing assumption is wrong and changes.

## Success metrics

Targets below are pilot targets set before the pilot, not results. Each
metric names how it is measured so the operator can check it without
trusting FareLine.

| Metric | How it is measured | Pilot target | Fail signal |
|---|---|---|---|
| Gate throughput | Timed passengers per minute, FareLine lane against existing lane, same period | At least as fast as the existing lane | Slower after shadow mode |
| Offline accept rate | Accepted slips divided by presented slips while the gate has no signal | 98 percent or higher, rejects explained by named checks | Unexplained rejects |
| Settlement completeness | Settled value divided by accepted slip value, per gate, from vault totals | 100 percent inside the 7 day settlement grace | Any slip expiring unsettled |
| Loss beyond locked caps | Accepted value that cannot settle because caps were reached | Zero during the pilot | Any occurrence pauses the pilot |
| Reconciliation match | Vault per-gate totals against operator manual count | Exact match, or every difference traced to a named slip | Untraced differences |
| Repeat usage | Passes used on 3 or more separate days (campus and rural paths) | Majority of active passes | Passes used once and abandoned |
| Staff burden | Gate staff minutes per shift on sync, settlement and exceptions | Under 15 minutes per shift | Extra headcount needed |

## Validation evidence so far, and the next evidence to earn

Evidence ladder, honest rungs only. Rung 1, built and self-tested:
testnet lock, offline verify, batch settle, replay and tamper rejection,
refund after expiry with closed-pass rejection, all with explorer links in
the README proof table. Rung 2, outside operator: Maskur ran the written
guide himself, pass 8, offline ACCEPT, duplicate REJECT, settle on chain,
ease 6 of 10, and his criticism changed the gate flow. Rung 3, partly earned on 27 December 2026: two physical phones in
airplane mode, Andi as passenger and Ajeng as gate, Pass 24, camera QR
scan, offline ACCEPT with 0 internet calls, settle 0.5 USDC at gate 101,
tx d108463d968aa1594f3fcc61f1bfa236d4e7109b42f432f15b41af66b42002fd,
ledger 6462608 (docs/two-phone-proof.md). The operator conversation
part of rung 3 was earned the same day: Sugeng Rahayu, parking
attendant in front of Pasar Boja market, Kendal, tried FareLine and
said signal drops when the market is crowded, the worst queue is
07.00 to 09.00, and his biggest objection is ease of use plus what
happens if the gate phone dies or errors (translated from Indonesian,
original kept in docs/venue-operator.md). Still not earned: 3 to 5
outside testers on different physical devices.

Why would a passenger lock USDC? In this demo they do not bring USDC: the
app buys Circle testnet USDC with Friendbot test XLM so judges can run it
with no wallet. The production answer is the operator-funded event pass
already in the app: the organizer locks once, attendees sign offline with
a device key and fund nothing, unspent funds refund to the organizer.
Commuter passes would need cash or bank on-ramp and fee sponsorship so
passengers never hold XLM; that path is designed, not built, and is not
claimed.

## What is not proven yet

- No operator has agreed to a pilot. The three paths above are the plan
  for the first conversation, not a pipeline.
- No real passengers, real fares or real money. The demo locks Circle
  testnet USDC, bought with Friendbot test XLM on the Stellar DEX, in
  browser generated accounts. Testnet USDC has no value.
- Gate throughput with real QR scanning in a crowd is unmeasured. The
  demo accepts pasted codes and camera scans, but no timed field test
  exists.
- Mainnet deployment is not done. The demo vault runs on Circle testnet
  USDC; a mainnet deployment would use the mainnet USDC SAC, and that is
  untested with real value. The earlier testnet XLM deployment is
  historical.
- Passenger onboarding is not solved. There is no passkey or wallet
  connect flow in this build, and funding a pass from cash or a bank
  account is an open product question, not a feature.
- The offline race loss rate in the field is unknown. The bound is
  enforced on chain and stated in [limits.md](limits.md), but how often
  real riders would hit it has never been observed.
- Hardware integration is untested. The gate runs as a web app on a
  phone; existing validator hardware has not been integrated.
- Fare collection and e-money regulation differs by jurisdiction and has
  not been reviewed for any specific market. A pilot needs that check
  before real fares move.

## Adoption path after a pilot

1. One venue, one event series, testnet to mainnet with a stablecoin SAC,
   only after the pilot metrics above are met.
2. Gate app on existing validator hardware or phones, registry sync at
   shift start, settlement at shift end.
3. Transit pilot on one route with zone fares and commuter passes.
4. Operator dashboard exports per gate and route from vault totals and
   transfer events, no new accounting format.
