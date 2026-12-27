# Outside tester run, 21 December 2026

Maskur is a real outside operator/user who ran the FareLine demo from the written guide on
21 December 2026. Stated plainly, as he reported it: this was two separate browser profiles, one as Passenger and
one as Gate, using the in-app Offline mode switch and pasting the slip code.
The unproven part is the format, not the person: it was not two physical phones, not a camera QR scan, and not airplane mode
on a real phone. It proves the pass, sync, offline verify in the UI,
duplicate-slip rejection and settlement flow. It does not prove camera
scanning or real-device airplane mode.

## What happened

- Passenger locked 5 USDC, cap per slip 2 USDC, total cap 5 USDC, pass
  length 7 days. Pass 8 opened.
- Gate synced Pass 8, passenger signed a City Loop zone 1 slip for 0.5 USDC
  at Central Station Gate A (gate 101).
- Offline verify: ACCEPT, internet calls while checking: 0, slip queued,
  must-settle-by shown.
- Same slip verified again: REJECT, already accepted at that gate, queue
  still held one slip.
- Settlement succeeded on Stellar testnet:
  [tx e4631437...](https://stellar.expert/explorer/testnet/tx/e4631437518586db2e1477a3d2a99647a36c1b7a01f461857d2b5f9387a26ccc),
  ledger 6369449, 21 December 2026 23:35 WIB, settle_batch for Pass 8,
  route 1, gate 101, zone 1, nonce 1, 0.5 USDC.
- Total time about 6 minutes, including recovering from the two traps
  below. Ease rating from the tester: 6/10.

## Criticism, and what changed because of it

1. The guide never told the gate device to create demo accounts, so the
   first settlement failed for lack of a fee payer, and the button lived on
   the Passenger stop. Fixed: the Gate stop now opens with a gate setup
   card and a "Set up this gate (fee payer)" button. It creates only the
   gate fee-payer account, locks no fare money and opens no pass.
2. The pass id sync field arrived prefilled with a previous pass id, the
   first typed value was missed, the wrong pass synced, and synced passes
   stacked with no active marker. Fixed: the field starts empty on purpose
   and says so, syncing marks that pass as the active pass target, older
   synced passes are labelled previously synced, and the field clears after
   a successful sync.
3. The accepted slip code stayed in the box, inviting a second tap, and the
   duplicate rejection spoke developer language. Fixed: the slip code box
   clears on ACCEPT, and the duplicate check now reads "This slip has not
   been used at this gate before" with "Already used here" guidance.
4. Fetch, XHR and network-attempt wording meant nothing to a gate operator.
   Fixed: the counter now reads "Internet calls while checking that slip"
   and explains that zero means the check happened on the device with no
   signal used.

Still open from his feedback: bigger QR for scanning, queue backup if the
phone dies, remaining locked and cap shown at the gate, payout address
explained in operator words, and handling the same slip accepted at two
gates before settlement. No venue operator has run FareLine in live operations yet. Physical-phone and camera evidence was added later, on 27 December 2026, in docs/two-phone-proof.md.

## Follow-up fixes from the same feedback

The remaining operator gaps from that run were closed in the app: the gate
queue can be exported to a JSON backup file and imported on a replacement
gate with shape validation, duplicate skipping and offline re-verification
for synced passes; the passenger ticket has a full-screen large QR for the
gate scan; camera scanning falls back to a local QR decoder (jsQR) where
BarcodeDetector is unavailable, with paste code still available; and the
gate shows remaining locked balance and remaining total cap from the synced
registry, plus where settlement money goes. The honest scope of that run is unchanged: it was not two physical phones, not a camera scan, and not airplane mode on a real phone. That format was proven separately on 27 December 2026 with two physical phones in airplane mode, Pass 24, settle tx d108463d968aa1594f3fcc61f1bfa236d4e7109b42f432f15b41af66b42002fd at ledger 6462608; see docs/two-phone-proof.md.
