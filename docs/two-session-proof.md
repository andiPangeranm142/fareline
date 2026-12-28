# Two-session proof: passenger and gate as separate processes

The end-to-end script (`app/scripts/e2e.mjs`) runs the passenger and the gate
in one process, which leaves a fair question open: does the flow still work
when the two sides share no memory at all? This proof answers it. The
passenger and the gate run as two separate Node processes, one after the
other. The passenger process exits before the gate process starts. The only
artifact handed from one to the other is a file containing one slip code,
standing in for the QR code a passenger would show at a validator.

## How the two sessions are separated

| | Passenger session | Gate session |
|---|---|---|
| Script | `app/scripts/two-session/passenger-session.mjs` | `app/scripts/two-session/gate-session.mjs` |
| Keys | Fresh passenger account and device key, generated in process, never printed, never written to disk | Fresh gate account, generated in process |
| Online phase | Friendbot funding, a USDC trustline and DEX swap, then `open_pass` locks 5 USDC and registers the device public key and caps | Builds its pass registry from chain data alone: scans recent `pass_opened` vault events, reads each pass with `get_pass`, confirms every route fare and the gate payout with `get_route` and `get_gate` |
| Offline phase | Signs one fare slip and writes the slip code file | Reads the slip code file, decodes it, runs `verifySlipOffline` against the synced registry, and rejects a tampered copy |
| Online phase after | None. The process has exited | `settle_batch` on Stellar testnet, then readback of totals, pass state and nullifier, plus a replay attempt |

Two details carry the separation claim:

1. The gate does not learn the pass id from the passenger. The vault has no
   "list passes" call, so the gate discovers passes the way an operator
   backend would: by indexing `pass_opened` contract events from the RPC
   (last 100,000 ledgers, newest 50 passes synced) and reading each pass
   from chain. The slip code file is first opened in the offline phase.
2. Both offline phases run under a network guard
   (`app/scripts/two-session/network-guard.mjs`). While it is installed, any
   global `fetch` call and any TCP connect attempt throws immediately and is
   counted. That covers the Stellar SDK RPC client, so a phase that
   completes with a count of 0 made no network call to the chain or anywhere
   else. The app level network cut in `app/src/stellar.js` is also on.

Both sides report the sha256 of the slip code. The orchestrator
(`app/scripts/two-session/run.mjs`) asserts the hashes match, the process
ids differ, the pass the gate settled is the pass the passenger opened, and
both offline network attempt counts are 0.

## Recorded run, 20 December 2026

One full run on the earlier XLM testnet vault (the current script locks
Circle testnet USDC in the vault named in the README). That run used
the deployed testnet vault
`CDT6L3P7I7P5FMW4SWKDOGWR7HAAXCXAAB7CO4PTKY3FYIJKNFJUPYLE`:

| Fact | Value |
|---|---|
| Passenger process | pid 4965, account `GCNBHGGAWU5EADRKQSXMRFYEILHAPF6NU5RM667JEW4BZM73ZNN5CYMZ`, device public key `GDVB4TZMIWQIAFGUQNNNNFGO4ZON4AWAXM7MRQULVBNJN5DBRAC3HKVU` |
| Pass opened | Pass 6, 5 XLM locked, per-slip cap 2 XLM, total cap 5 XLM, tx [`88d83be83b996e61407e9411f2909d359134859a7068432fc14ad3354db2223a`](https://stellar.expert/explorer/testnet/tx/88d83be83b996e61407e9411f2909d359134859a7068432fc14ad3354db2223a) (ledger 6350921, return value 6) |
| Slip | Route 1 (City Loop), gate 101, zone 1, 0.5 XLM (5,000,000 stroops), nonce 1, signed offline with 0 network attempts |
| Slip code sha256 | `e59b92ea6b0a6d3a5eae4ddd29335d11395277b1ef2bc657d5d9938e58cd6110`, identical as written by the passenger and as read by the gate |
| Gate process | pid 4999, account `GDFRNRALVOI6MVBN3DEC5PNQ4CRPAQKMD6VO36BPGS4UTSQPAHADVRHU`, started after the passenger process exited |
| Gate sync | Ledgers 6250924 to 6350924 scanned, 6 `pass_opened` events found, 6 passes synced, all 3 route fares and the gate 101 payout confirmed on chain |
| Offline verdict | ACCEPT, all 10 checks pass (pass known, fare, zone, gate, both expiries, both caps, fresh nonce, device signature), 0 network attempts, tampered fare rejected in the same offline phase |
| Settlement | 5,000,000 stroops to the gate 101 muxed contract payout `WD3D65VJXVNZEMFPYTNYX7TASEZF6EDLIVZGLT33QGI3CO2BYNXCSAAAAAAAAAAAMUS2K`, tx [`7f32285cc6617a9a16bcb22a8ff69f31b0e93f8cd7626c924f269a0b0f020386`](https://stellar.expert/explorer/testnet/tx/7f32285cc6617a9a16bcb22a8ff69f31b0e93f8cd7626c924f269a0b0f020386) (ledger 6350926, return value 5000000) |
| Readback | Gate 101 route 1 totals moved from 20,000,000 stroops over 4 slips to 25,000,000 over 5, exactly this slip. Pass 6 settled total 5,000,000 stroops, nullifier for nonce 1 used, replay of the same slip rejected on chain with the nullifier error |

The totals include earlier demo settlements on the same gate and route, so
the delta, not the absolute number, is the evidence for this run. The same
record is in `docs/proof-xlm.json` under `twoSessionProof`.

## Reproduce it

From the repository root, after `npm install` in `app/`:

```sh
node app/scripts/two-session/run.mjs
```

This creates a fresh temporary run directory, spawns the passenger process,
waits for it to exit, then spawns the gate process, and prints both
sessions plus a summary. Pass a directory to keep the slip code file and the
gate result JSON in a known place:

```sh
node app/scripts/two-session/run.mjs /tmp/fareline-two-session
```

Or run the two sessions by hand, in two terminals or one after the other.
The gate command is the only one that reads the slip file:

```sh
node app/scripts/two-session/passenger-session.mjs --slip-out /tmp/fareline-slip.txt
node app/scripts/two-session/gate-session.mjs --slip-in /tmp/fareline-slip.txt
```

Every run creates fresh Friendbot funded testnet accounts, opens a new pass
and produces new transactions. Nothing is reused between runs, and no real
funds are involved. Run the gate session reasonably soon after the
passenger session: the slip expires one hour after signing, and the gate
sync window covers the last 100,000 ledgers.

## What this does not prove

- Separate processes on one machine are not separate devices. The slip code
  file stands in for a QR scan; no camera, phone or second computer was
  involved in this run.
- The network guard is in-process instrumentation, not an operating system
  firewall. It proves the offline code paths attempted no fetch and no TCP
  connection; it does not prove the machine had no network.
- Both sessions read the same deployment config (contract ids, route and
  gate names). The fare, zone, payout and mux id facts inside it are checked
  against chain state during gate sync, but the names remain display data.
- The gate registry is the newest 50 passes opened in the last 100,000
  ledgers. A pass older than that window would not be in the registry and
  its slip would be rejected offline as unknown, which is the honest
  failure mode of a stale gate sync. See `docs/limits.md` for the wider
  threat model, including offline double-spend bounds.
- A slip code is a bearer artifact until it settles: anyone holding the
  code could present it first. The nullifier makes the second presentation
  worthless, and the caps bound the loss, but the code itself is not tied
  to a person.
