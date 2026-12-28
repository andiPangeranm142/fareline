# Pilot kit: Pasar Boja parking gate

This kit turns the Pasar Boja operator feedback into a ready shadow pilot.
It is not a pilot agreement. Sugeng Rahayu tried FareLine on 27 December
2026 and gave qualitative feedback: signal drops when the market is
crowded, the worst queue is 07.00 to 09.00, buttons must stay easy, and a
dead gate phone needs a clear answer. No customer, pilot, partnership,
willingness to pay or live operation is claimed.

## The smallest useful pilot

One parking entrance, one gate phone, shadow mode beside the existing
cash flow for three mornings, 07.00 to 09.00. Cash stays primary. FareLine
only records what would have happened.

Setup before day one:

- Fixed parking fare and zone agreed in writing.
- Pass locked ceiling set from the risk calculator in the Pilot stop, with the
  tolerated loss per pass written down before the pilot starts.
- Gate phone synced before 07.00. Registry sync age checked on screen.
- Queue backup exported after every shift. Replacement phone import tested
  once before the first morning, because the operator asked what happens
  if the phone dies.
- Stop rule agreed: any accepted value beyond the written cap bound, any
  queue slower than cash, or any staff confusion that needs outside help
  pauses the pilot.

## What gets measured

| Measure | How | Decision use |
|---|---|---|
| Seconds per vehicle | Timed sample beside the cash flow, same morning | Must not slow the 07.00 to 09.00 queue |
| Offline accepts | Accepted slips while signal is poor, with internet calls counted | Proves the gate keeps moving |
| Duplicate rejects | Second scan of the same slip | Proves local replay protection |
| Settlement completeness | Settled value over accepted value | Must reach 100 percent inside the bound |
| Uncollectible value | Accepted value above min(locked, total cap) | Compared with the written tolerance |
| Staff burden | Minutes spent on sync, settle, backup and exceptions | Must stay easy for non-technical staff |
| Dead-phone drill | Export queue, import on a second phone, settle from there | Answers the operator objection with proof |

## Gate staff card

1. Before the queue: open Gate, sync, check the sync age is fresh.
2. At the vehicle: scan the QR, tap verify once, read ACCEPT or REJECT.
3. REJECT means cash as usual. Never argue with the screen in the queue.
4. After the queue: settle the queued batch, export the queue backup.
5. Phone dies: use the replacement phone, import the backup, settle.
   Slips accepted after the last backup are the known gap, so backup
   after every busy period.

## What this kit does not prove

No operator has agreed to run it. No throughput, loss rate, willingness to
pay or adoption is claimed. The kit exists so the first pilot conversation
starts from the operator's own objections, measured in his busiest hours,
instead of a generic demo.
