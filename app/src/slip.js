// Fare slip logic shared by the passenger, gate and operator screens.
// The canonical message must match contracts/fare-vault/src/lib.rs exactly.
import { Keypair } from '@stellar/stellar-sdk';

export const STROOPS = 10_000_000n;

export function toStroops(amount) {
  const text = String(amount).trim();
  if (!/^\d+(\.\d{1,7})?$/.test(text)) throw new Error('Enter an amount with up to 7 decimals.');
  const [whole, frac = ''] = text.split('.');
  return BigInt(whole) * STROOPS + BigInt(frac.padEnd(7, '0'));
}

export function fromStroops(stroops) {
  const value = BigInt(stroops);
  const whole = value / STROOPS;
  const frac = (value % STROOPS).toString().padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export function canonicalMessage(slip) {
  return [
    'FARELINE1',
    slip.passId,
    slip.routeId,
    slip.gateId,
    slip.zone,
    BigInt(slip.amountStroops).toString(),
    slip.nonce,
    slip.expiry
  ].join('|');
}

export function signSlip(deviceKeypair, fields) {
  const slip = { ...fields, amountStroops: BigInt(fields.amountStroops).toString() };
  const signature = deviceKeypair.sign(Buffer.from(canonicalMessage(slip), 'utf8'));
  return { ...slip, signature: Buffer.from(signature).toString('base64') };
}

export function encodeSlipCode(slip) {
  const json = JSON.stringify(slip);
  // Manual base64url: the browser Buffer polyfill does not know the encoding.
  return Buffer.from(json, 'utf8').toString('base64')
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function decodeSlipCode(code) {
  const text = String(code).trim();
  let parsed;
  try {
    const base64 = text.replaceAll('-', '+').replaceAll('_', '/');
    parsed = JSON.parse(text.startsWith('{') ? text : Buffer.from(base64, 'base64').toString('utf8'));
  } catch {
    throw new Error('That slip code could not be read. Paste the full code from the passenger screen.');
  }
  const required = ['passId', 'routeId', 'gateId', 'zone', 'amountStroops', 'nonce', 'expiry', 'signature'];
  for (const field of required) {
    if (parsed[field] === undefined || parsed[field] === '') throw new Error(`Slip is missing ${field}.`);
  }
  return parsed;
}

export function nullifierKey(slip) {
  return `${slip.passId}:${slip.nonce}`;
}

/**
 * Offline gate verification. No network is touched here: the gate uses the
 * pass registry and fare table it synced while it still had signal.
 * Returns every failed check so the validator screen can name the reason.
 */
export function verifySlipOffline(slip, context) {
  const checks = [];
  const add = (label, ok, detail) => checks.push({ label, ok, detail });

  const pass = context.passes?.[String(slip.passId)];
  add('Pass known to this gate', Boolean(pass),
    pass ? `Pass ${slip.passId} synced from chain.` : 'Sync the pass registry while online first.');

  const route = context.routes?.find((r) => r.id === Number(slip.routeId));
  add('Route and fare match the fare table', Boolean(route) && BigInt(slip.amountStroops) === BigInt(route.fareStroops),
    route ? `Route ${route.id} fare is ${fromStroops(route.fareStroops)}.` : 'Unknown route.');

  add('Zone matches the route', Boolean(route) && Number(slip.zone) === Number(route.zone),
    route ? `Route zone ${route.zone}, slip zone ${slip.zone}.` : 'Unknown route.');

  add('Slip is for this gate', Number(slip.gateId) === Number(context.gateId),
    `Slip gate ${slip.gateId}, this gate ${context.gateId}.`);

  const now = context.nowSeconds ?? Math.floor(Date.now() / 1000);
  add('Slip has not expired', Number(slip.expiry) >= now,
    `Expires ${new Date(Number(slip.expiry) * 1000).toLocaleString()}.`);

  if (pass) {
    add('Slip expiry inside pass expiry', Number(slip.expiry) <= Number(pass.expiry),
      `Pass expires ${new Date(Number(pass.expiry) * 1000).toLocaleString()}.`);
    add('Within per-slip cap', BigInt(slip.amountStroops) <= BigInt(pass.capPerSlipStroops),
      `Cap per slip ${fromStroops(pass.capPerSlipStroops)}.`);
    const alreadyQueued = (context.queue ?? [])
      .filter((q) => String(q.passId) === String(slip.passId))
      .reduce((sum, q) => sum + BigInt(q.amountStroops), 0n);
    const projected = BigInt(pass.settledStroops ?? 0) + alreadyQueued + BigInt(slip.amountStroops);
    add('Within locked total cap', projected <= BigInt(pass.totalCapStroops),
      `Settled plus queued plus this slip: ${fromStroops(projected)} of ${fromStroops(pass.totalCapStroops)} cap.`);
  }

  const seen = new Set(context.seenNullifiers ?? []);
  add('Nonce not seen at this gate', !seen.has(nullifierKey(slip)),
    seen.has(nullifierKey(slip)) ? 'This exact slip was already accepted here.' : `Nonce ${slip.nonce} is fresh here.`);

  let signatureOk = false;
  if (pass?.devicePubkey) {
    try {
      signatureOk = Keypair.fromPublicKey(pass.devicePubkey).verify(
        Buffer.from(canonicalMessage(slip), 'utf8'),
        Buffer.from(slip.signature, 'base64')
      );
    } catch {
      signatureOk = false;
    }
  }
  add('Device signature valid', signatureOk,
    signatureOk ? 'Signed by the device key registered on chain.' : 'Signature does not match the registered device key.');

  return { ok: checks.every((c) => c.ok), checks };
}

export function muxedContractAddress(StrKey, contractId, muxId) {
  const raw = Buffer.concat([
    Buffer.from(StrKey.decodeContract(contractId)),
    Buffer.from(BigInt(muxId).toString(16).padStart(16, '0'), 'hex')
  ]);
  return StrKey.encodeMuxedContract(raw);
}


export const SETTLEMENT_GRACE_SECONDS = 7 * 24 * 60 * 60;

// The vault accepts settlement up to 7 days after slip presentation expiry.
// The gate queue surfaces that hard deadline so operators never discover it
// after the fare is already uncollectable.
export function mustSettleBy(slip) {
  return Number(slip.expiry) + SETTLEMENT_GRACE_SECONDS;
}

export function settlementWindow(slip, nowSeconds = Math.floor(Date.now() / 1000)) {
  const deadline = mustSettleBy(slip);
  const secondsLeft = deadline - nowSeconds;
  const status = secondsLeft < 0 ? 'overdue' : secondsLeft < 24 * 60 * 60 ? 'urgent' : 'open';
  return { deadline, secondsLeft, status };
}

export function formatSettlementWindow(slip, nowSeconds = Math.floor(Date.now() / 1000)) {
  const { deadline, secondsLeft, status } = settlementWindow(slip, nowSeconds);
  const when = new Date(deadline * 1000).toLocaleString();
  if (status === 'overdue') return `Must settle by ${when}. Overdue: the vault grace window has closed.`;
  const days = Math.floor(secondsLeft / 86400);
  const hours = Math.floor((secondsLeft % 86400) / 3600);
  const left = days > 0 ? `${days}d ${hours}h left` : `${hours}h left`;
  return `Must settle by ${when} (${left}).`;
}
