# FareLine market notes

## Problem

Fare collection fails exactly where crowds gather: stadium gates, tunnels,
underground stations, rural bus routes and festival entrances. Card
terminals need signal or accept chargeback risk. Cash slows boarding and
leaks. QR payment apps need the passenger phone online at the worst moment.

## Beachhead

Event and stadium gates first. Fares are fixed, gates are known, passes are
short lived, and the operator feels the pain in one evening. A short pass
expiry also makes the offline risk bound smallest where the product starts.
Commuter transit is the expansion: longer passes, zone pricing, daily
settlement, the same contracts.

## Why the fare vertical wins against general offline payments

General offline payment tools must accept any amount to any merchant, so
caps are guesswork and reconciliation is a spreadsheet. A fare network
knows its prices in advance. Fixed route fares, zones, gate identity and
pass expiry become enforceable rules in the vault, and muxed payout
addresses make per-gate reconciliation match how operators already close
their books.

## Pricing sketch

Assumptions, stated so they can be challenged: a mid size venue runs 20
gates and sells 30,000 event passes a month. FareLine charges the operator
a flat platform fee per active gate plus a small settlement fee per batch,
not per slip, because batching is where the chain cost already sits. At
100 dollars per gate per month the venue pays 2,000 dollars monthly before
settlement fees, against cash handling, terminal rental and failed payment
losses it already carries. These are planning assumptions, not measured
revenue, and no customer is claimed.

## Adoption path

1. One venue, one event series, testnet to mainnet with a stablecoin SAC.
2. Gate app on existing validator hardware or phones, registry sync at
   shift start, settlement at shift end.
3. Transit pilot on one route with zone fares and commuter passes.
4. Operator dashboard exports per gate and route from vault totals and
   transfer events, no new accounting format.
