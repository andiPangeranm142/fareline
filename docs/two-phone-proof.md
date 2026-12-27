# Two physical phone run, 27 December 2026

FareLine was run on two physical phones: Andi held the passenger phone and
Ajeng held the gate phone. This is the format the earlier outside-operator
run did not cover.

## What happened

- Passenger phone: demo accounts created and funded, 5 USDC locked, cap per
  slip 2 USDC, total cap 5 USDC, pass length 7 days. Pass 24 opened.
- Gate phone, while online: gate fee payer set up, Pass 24 synced from
  chain, This gate set to Central Station Gate A (gate 101).
- Passenger phone: City Loop slip signed for gate 101 and shown as a large
  QR.
- Both phones were switched to airplane mode. On the gate phone the
  in-app Offline mode switch was turned on, the passenger QR was scanned
  with the camera, and offline verification returned ACCEPT with
  "Internet calls while checking that slip: 0".
- After airplane mode was switched off on the gate phone, the queued slip
  settled on Stellar testnet: 1 slip, 0.5 USDC, gate 101, Pass 24,
  nonce 1, accepted 27 December 2026 08:57:30 WIB, settled 08:58:20 WIB.
  Transaction
  [d108463d968aa1594f3fcc61f1bfa236d4e7109b42f432f15b41af66b42002fd](https://stellar.expert/explorer/testnet/tx/d108463d968aa1594f3fcc61f1bfa236d4e7109b42f432f15b41af66b42002fd),
  ledger 6462608, successful on Horizon testnet.

## Evidence

Screenshots from both phones and the gate phone screen recording are in
the evidence folder:
https://drive.google.com/drive/folders/1UmloC5ogogr83MMZD_5mr8Jwj9RoHy-g

## Honest scope

This proves the two-physical-phone format: camera QR scan, real airplane
mode on both devices, local offline verification with zero internet calls,
and on-chain settlement of the queued slip. It does not prove a venue
operator in live operations, real passengers, real money, crowd throughput
at a gate, or mainnet deployment. A duplicate second scan in this run is
not claimed here; duplicate rejection is proven separately in the
outside-operator run (docs/outside-tester.md) and the attack tour.
