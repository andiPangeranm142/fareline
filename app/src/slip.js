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
  const sign = value < 0n ? '-' : '';
  const abs = value < 0n ? -value : value;
  const whole = abs / STROOPS;
  const frac = (abs % STROOPS).toString().padStart(7, '0').replace(/0+$/, '');
  return frac ? `${sign}${whole}.${frac}` : `${sign}${whole}`;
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

const U32_MAX = 4294967295;
const I128_MAX = (1n << 127n) - 1n;

function slipFieldError(field, why) {
  return new Error(`Slip field ${field} is invalid: ${why}. Paste the full code from the passenger screen.`);
}

function requireIntField(parsed, field, { min, max }) {
  const value = parsed[field];
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw slipFieldError(field, 'expected a whole number');
  }
  if (value < min || value > max) throw slipFieldError(field, `expected ${min} to ${max}`);
  return value;
}

/**
 * Strict slip shape validation. A slip code is untrusted input at the gate,
 * so every field is type and range checked before any arithmetic or
 * signature work happens. Returns a normalized slip with only known fields.
 */
export function validateSlipShape(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('That slip code could not be read. Paste the full code from the passenger screen.');
  }
  const required = ['passId', 'routeId', 'gateId', 'zone', 'amountStroops', 'nonce', 'expiry', 'signature'];
  for (const field of required) {
    if (parsed[field] === undefined || parsed[field] === null || parsed[field] === '') {
      throw new Error(`Slip is missing ${field}.`);
    }
  }
  const amount = parsed.amountStroops;
  if (typeof amount !== 'string' || !/^\d+$/.test(amount)) {
    throw slipFieldError('amountStroops', 'expected a decimal string of stroops');
  }
  const amountValue = BigInt(amount);
  if (amountValue <= 0n || amountValue > I128_MAX) {
    throw slipFieldError('amountStroops', 'expected a positive amount inside the vault i128 range');
  }
  const signature = parsed.signature;
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(signature)
    || Buffer.from(signature, 'base64').length !== 64) {
    throw slipFieldError('signature', 'expected a base64 ed25519 signature of 64 bytes');
  }
  return {
    passId: requireIntField(parsed, 'passId', { min: 1, max: Number.MAX_SAFE_INTEGER }),
    routeId: requireIntField(parsed, 'routeId', { min: 1, max: U32_MAX }),
    gateId: requireIntField(parsed, 'gateId', { min: 1, max: U32_MAX }),
    zone: requireIntField(parsed, 'zone', { min: 0, max: U32_MAX }),
    amountStroops: amountValue.toString(),
    nonce: requireIntField(parsed, 'nonce', { min: 0, max: Number.MAX_SAFE_INTEGER }),
    expiry: requireIntField(parsed, 'expiry', { min: 1, max: Number.MAX_SAFE_INTEGER }),
    signature
  };
}

export function decodeSlipCode(code) {
  const text = String(code).trim();
  let parsed;
  try {
    if (text.startsWith('{')) {
      parsed = JSON.parse(text);
    } else {
      if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('not base64url');
      const base64 = text.replaceAll('-', '+').replaceAll('_', '/');
      const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
      parsed = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    }
  } catch {
    throw new Error('That slip code could not be read. Paste the full code from the passenger screen.');
  }
  return validateSlipShape(parsed);
}

export function nullifierKey(slip) {
  return `${slip.passId}:${slip.nonce}`;
}

/**
 * Offline gate verification. No network is touched here: the gate uses the
 * pass registry and fare table it synced while it still had signal.
 * Returns every failed check so the validator screen can name the reason.
 */
export function verifySlipOffline(rawSlip, context) {
  const checks = [];
  const add = (label, ok, detail) => checks.push({ label, ok, detail });

  let slip;
  try {
    slip = validateSlipShape(rawSlip);
    add('Slip fields are well-formed', true, 'Every field passed type and range validation.');
  } catch (error) {
    add('Slip fields are well-formed', false, error.message);
    return { ok: false, checks };
  }

  const pass = context.passes?.[String(slip.passId)];
  add('Pass known to this gate', Boolean(pass),
    pass ? `Pass ${slip.passId} synced from chain.` : 'Sync the pass registry while online first.');

  if (pass) {
    // A closed pass was refunded after expiry. The vault rejects its slips
    // with PassClosed, so the gate must reject them offline too instead of
    // queueing a fare that can never settle.
    add('Pass is open, not closed or refunded', !pass.closed,
      pass.closed
        ? 'This pass is closed on chain. Its unspent funds were refunded, so this slip cannot settle.'
        : 'Pass is open in the synced registry.');
  }

  const route = context.routes?.find((r) => r.id === Number(slip.routeId));
  add('Route and fare match the fare table', Boolean(route) && BigInt(slip.amountStroops) === BigInt(route.fareStroops),
    route ? `Route ${route.id} fare is ${fromStroops(route.fareStroops)}.` : 'Unknown route.');

  if (route) {
    add('Route is active', route.active !== false,
      route.active === false
        ? 'This route was deactivated on chain. The vault rejects its slips, so the gate does too.'
        : 'Route is active in the synced fare table.');
  }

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
    if (pass.lockedStroops !== undefined) {
      add('Within locked balance', projected <= BigInt(pass.lockedStroops),
        `Settled plus queued plus this slip: ${fromStroops(projected)} of ${fromStroops(pass.lockedStroops)} locked.`);
    }
  }

  const seen = new Set(context.seenNullifiers ?? []);
  add('This slip has not been used at this gate before', !seen.has(nullifierKey(slip)),
    seen.has(nullifierKey(slip))
      ? 'Already used here. This exact slip was accepted at this gate before, so it cannot be accepted again. Ask the passenger for a new slip.'
      : 'This slip is new at this gate.');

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
