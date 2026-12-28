// Measured multi-gate race variations, local and reproducible. No network,
// no contract change, no new on-chain transaction.
//
// Every scenario in multiGateRaceScenarios() is measured the same way: one
// device key signs separate gate-bound slips, and each gate verifies with
// only its own synced pass registry, fare table, queue and seen nullifiers,
// exactly like verifySlipOffline in the app. Settlement is then applied
// slip by slip in the scenario order against min(locked, total cap), the
// ceiling the vault enforces. The measured totals are cross-checked
// against simulateMultiGateRaceScenario and the script fails on any
// mismatch, so the printed numbers are both signed-slip measurements and
// engine results.
//
// Reproducible: the device key comes from a fixed test seed and the clock
// is fixed, so reruns print byte-identical JSON. The seed is a test key
// only and holds no funds.
import { Keypair } from '@stellar/stellar-sdk';
import { fromStroops, signSlip, toStroops, verifySlipOffline } from '../src/slip.js';
import { multiGateRaceScenarios, simulateMultiGateRaceScenario } from '../src/risk.js';

const FIXED_NOW_SECONDS = 1767225600; // 2026-01-01T00:00:00Z
const PASS_ID = 9001;
const device = Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(7));

function usdc(stroops) {
  return Number(fromStroops(stroops));
}

function measureScenario(scenario) {
  const lockedStroops = toStroops(String(scenario.locked));
  const totalCapStroops = toStroops(String(scenario.totalCap));
  const ceilingStroops = lockedStroops < totalCapStroops ? lockedStroops : totalCapStroops;
  const gates = scenario.gates.map((gate, index) => ({
    gateId: gate.gateId,
    fare: gate.fare ?? scenario.fare,
    fareStroops: toStroops(String(gate.fare ?? scenario.fare)),
    routeId: index + 1,
    attemptsByRound: gate.attemptsByRound ?? [gate.slips],
    queue: [],
    seenNullifiers: [],
    attemptedSlips: 0,
    acceptedSlips: 0,
    rejectedLocallySlips: 0,
    acceptedStroops: 0n,
    collectibleSlips: 0,
    collectibleStroops: 0n,
    uncollectibleSlips: 0,
    uncollectibleStroops: 0n
  }));
  const routes = gates.map((gate) => ({
    id: gate.routeId,
    fareStroops: gate.fareStroops.toString(),
    zone: 1,
    active: true
  }));
  const capPerSlipStroops = gates.reduce(
    (max, gate) => (gate.fareStroops > max ? gate.fareStroops : max),
    0n
  );
  // What every gate registry shows as settled. It only moves when a
  // settlement wave happens and gates sync after it. A registry sync with
  // no settlement leaves it at zero, which is the point of that scenario.
  let knownSettledStroops = 0n;
  let payoutStroops = 0n;
  let nonce = 1;
  const rejectedReasons = {};
  let replayCheckedGates = 0;
  let replayRejectedAtEveryGate = true;

  const settleQueued = () => {
    const byGateId = new Map(gates.map((gate) => [gate.gateId, gate]));
    let ordered;
    if (Array.isArray(scenario.settlementOrder)) {
      ordered = scenario.settlementOrder.map((gateId) => byGateId.get(gateId));
    } else if (scenario.settlementOrder === 'reverse') {
      ordered = [...gates].reverse();
    } else {
      ordered = gates;
    }
    const sequence = [];
    if (scenario.settlementOrder === 'round-robin') {
      const longest = Math.max(0, ...gates.map((gate) => gate.queue.length));
      for (let i = 0; i < longest; i += 1) {
        for (const gate of ordered) {
          if (i < gate.queue.length) sequence.push({ gate, slip: gate.queue[i] });
        }
      }
    } else {
      for (const gate of ordered) {
        for (const slip of gate.queue) sequence.push({ gate, slip });
      }
    }
    for (const { gate, slip } of sequence) {
      const amount = BigInt(slip.amountStroops);
      if (amount <= ceilingStroops - payoutStroops) {
        payoutStroops += amount;
        gate.collectibleSlips += 1;
        gate.collectibleStroops += amount;
      } else {
        gate.uncollectibleSlips += 1;
        gate.uncollectibleStroops += amount;
      }
    }
    for (const gate of gates) gate.queue = [];
  };

  const rounds = Math.max(...gates.map((gate) => gate.attemptsByRound.length));
  for (let round = 0; round < rounds; round += 1) {
    for (const gate of gates) {
      const attempts = gate.attemptsByRound[round] ?? 0;
      for (let i = 0; i < attempts; i += 1) {
        const slip = signSlip(device, {
          passId: PASS_ID,
          routeId: gate.routeId,
          gateId: gate.gateId,
          zone: 1,
          amountStroops: gate.fareStroops,
          nonce: nonce++,
          expiry: FIXED_NOW_SECONDS + 3600
        });
        gate.attemptedSlips += 1;
        const result = verifySlipOffline(slip, {
          passes: {
            [PASS_ID]: {
              devicePubkey: device.publicKey(),
              capPerSlipStroops: capPerSlipStroops.toString(),
              totalCapStroops: totalCapStroops.toString(),
              lockedStroops: lockedStroops.toString(),
              settledStroops: knownSettledStroops.toString(),
              expiry: FIXED_NOW_SECONDS + 7 * 24 * 60 * 60,
              closed: false
            }
          },
          routes,
          gateId: gate.gateId,
          queue: gate.queue,
          seenNullifiers: gate.seenNullifiers,
          nowSeconds: FIXED_NOW_SECONDS
        });
        if (result.ok) {
          gate.queue.push(slip);
          gate.seenNullifiers.push(`${slip.passId}:${slip.nonce}`);
          gate.acceptedSlips += 1;
          gate.acceptedStroops += gate.fareStroops;
        } else {
          gate.rejectedLocallySlips += 1;
          const failed = result.checks.find((check) => !check.ok);
          const label = failed ? failed.label : 'unknown';
          rejectedReasons[label] = (rejectedReasons[label] ?? 0) + 1;
        }
      }
      // Same slip again at the same gate must reject locally.
      if (round === 0 && gate.queue.length > 0) {
        replayCheckedGates += 1;
        const replay = verifySlipOffline(gate.queue[0], {
          passes: {
            [PASS_ID]: {
              devicePubkey: device.publicKey(),
              capPerSlipStroops: capPerSlipStroops.toString(),
              totalCapStroops: totalCapStroops.toString(),
              lockedStroops: lockedStroops.toString(),
              settledStroops: knownSettledStroops.toString(),
              expiry: FIXED_NOW_SECONDS + 7 * 24 * 60 * 60,
              closed: false
            }
          },
          routes,
          gateId: gate.gateId,
          queue: gate.queue,
          seenNullifiers: gate.seenNullifiers,
          nowSeconds: FIXED_NOW_SECONDS
        });
        if (replay.ok) replayRejectedAtEveryGate = false;
      }
    }
    const lastRound = round === rounds - 1;
    if (!lastRound && scenario.syncBetweenRounds === 'settle-and-sync') {
      settleQueued();
      knownSettledStroops = payoutStroops;
    }
  }
  settleQueued();

  const sum = (field) => gates.reduce((total, gate) => total + gate[field], 0);
  const sumStroops = (field) => gates.reduce((total, gate) => total + gate[field], 0n);
  const measured = {
    attemptedSlips: sum('attemptedSlips'),
    acceptedSlips: sum('acceptedSlips'),
    rejectedLocallySlips: sum('rejectedLocallySlips'),
    accepted: usdc(sumStroops('acceptedStroops')),
    collectible: usdc(sumStroops('collectibleStroops')),
    uncollectible: usdc(sumStroops('uncollectibleStroops')),
    payout: usdc(payoutStroops)
  };
  const rows = gates.map((gate) => ({
    gate: gate.gateId,
    fareUsdc: gate.fare,
    attemptedSlips: gate.attemptedSlips,
    acceptedSlips: gate.acceptedSlips,
    rejectedLocallySlips: gate.rejectedLocallySlips,
    acceptedUsdc: usdc(gate.acceptedStroops),
    collectibleSlips: gate.collectibleSlips,
    collectibleUsdc: usdc(gate.collectibleStroops),
    uncollectibleSlips: gate.uncollectibleSlips,
    uncollectibleUsdc: usdc(gate.uncollectibleStroops)
  }));

  const engine = simulateMultiGateRaceScenario(scenario);
  const mismatches = [];
  for (const field of ['attemptedSlips', 'acceptedSlips', 'rejectedLocallySlips',
    'accepted', 'collectible', 'uncollectible', 'payout']) {
    if (measured[field] !== engine[field]) {
      mismatches.push(`${field}: measured ${measured[field]}, engine ${engine[field]}`);
    }
  }
  engine.rows.forEach((engineRow, index) => {
    const row = rows[index];
    if (row.gate !== engineRow.gate
      || row.acceptedUsdc !== engineRow.accepted
      || row.collectibleUsdc !== engineRow.collectible
      || row.uncollectibleUsdc !== engineRow.uncollectible
      || row.rejectedLocallySlips !== engineRow.rejectedLocallySlips) {
      mismatches.push(`gate ${engineRow.gate} row differs from engine`);
    }
  });
  if (mismatches.length > 0) {
    throw new Error(`Scenario ${scenario.id} mismatch: ${mismatches.join('; ')}`);
  }
  if (payoutStroops > ceilingStroops) {
    throw new Error(`Scenario ${scenario.id} broke payout <= min(locked, totalCap).`);
  }

  return {
    id: scenario.id,
    description: scenario.description,
    inputs: {
      lockedUsdc: scenario.locked,
      totalCapUsdc: scenario.totalCap,
      ceilingUsdc: usdc(ceilingStroops),
      gates: gates.map((gate) => ({
        gateId: gate.gateId,
        fareUsdc: gate.fare,
        attemptsByRound: gate.attemptsByRound
      })),
      settlementOrder: scenario.settlementOrder,
      syncBetweenRounds: scenario.syncBetweenRounds
    },
    attemptedSlips: measured.attemptedSlips,
    acceptedSlips: measured.acceptedSlips,
    rejectedLocallySlips: measured.rejectedLocallySlips,
    rejectedLocallyReasons: rejectedReasons,
    replayCheckedGates,
    replayRejectedAtEveryGate,
    acceptedUsdc: measured.accepted,
    collectibleUsdc: measured.collectible,
    uncollectibleUsdc: measured.uncollectible,
    payoutUsdc: measured.payout,
    gatesFullyPaid: engine.gatesFullyPaid,
    gatesWithLoss: engine.gatesWithLoss,
    invariant: {
      payoutWithinCeiling: payoutStroops <= ceilingStroops,
      payoutUsdc: measured.payout,
      ceilingUsdc: usdc(ceilingStroops),
      collectiblePlusUncollectibleEqualsAccepted:
        engine.invariant.collectiblePlusUncollectibleEqualsAccepted
    },
    rows
  };
}

const scenarios = multiGateRaceScenarios().map(measureScenario);
console.log(JSON.stringify({
  scope: 'local measured race variations with real ed25519 slips and offline gate verification; settlement ceiling applied arithmetically in scenario order, no network call and no new on-chain transaction',
  reproducible: {
    deviceKey: 'fixed test seed, holds no funds',
    fixedNowSeconds: FIXED_NOW_SECONDS,
    reruns: 'byte-identical JSON'
  },
  invariant: 'payout <= min(locked, totalCap) and collectible + uncollectible = accepted in every scenario',
  summary: {
    scenarios: scenarios.length,
    invariantViolations: scenarios.filter((s) => !s.invariant.payoutWithinCeiling).length,
    scenariosWithUncollectibleValue: scenarios.filter((s) => s.uncollectibleUsdc > 0).length,
    scenariosFullyCollectible: scenarios.filter((s) => s.uncollectibleUsdc === 0).length,
    slipsAttemptedAcrossScenarios: scenarios.reduce((sum, s) => sum + s.attemptedSlips, 0),
    slipsAcceptedOfflineAcrossScenarios: scenarios.reduce((sum, s) => sum + s.acceptedSlips, 0),
    slipsRejectedLocallyAcrossScenarios: scenarios.reduce((sum, s) => sum + s.rejectedLocallySlips, 0)
  },
  scenarios
}, null, 2));
