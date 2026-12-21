// Optional PIN-encrypted keystore for the demo secrets in this browser.
//
// Honest boundary: a short numeric PIN has little entropy. PBKDF2 slows
// guessing down, but anyone who copies the encrypted blob can brute force a
// 4 digit PIN offline. This protects against casual access to an unlocked
// phone, not against a determined attacker, and it only encrypts the keys:
// pass, queue and receipt data in local storage stays readable. The demo is
// testnet only either way.

export const KEYSTORE_ITERATIONS = 210_000;

function toBase64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

function fromBase64(text) {
  return new Uint8Array(Buffer.from(String(text), 'base64'));
}

export function validatePin(pin) {
  const text = String(pin ?? '');
  if (!/^\d{4,12}$/.test(text)) {
    throw new Error('PIN must be 4 to 12 digits.');
  }
  return text;
}

async function deriveKey(pin, salt, iterations, subtle) {
  const material = await subtle.importKey(
    'raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']);
}

function subtleOrThrow(subtle) {
  const api = subtle ?? globalThis.crypto?.subtle;
  if (!api) throw new Error('WebCrypto is not available in this browser, so PIN protection cannot run here.');
  return api;
}

export async function encryptSecrets(secrets, pin, subtle) {
  const api = subtleOrThrow(subtle);
  const validPin = validatePin(pin);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(validPin, salt, KEYSTORE_ITERATIONS, api);
  const plaintext = new TextEncoder().encode(JSON.stringify(secrets));
  const ciphertext = await api.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return {
    v: 1,
    kdf: 'PBKDF2-SHA256',
    cipher: 'AES-GCM-256',
    iterations: KEYSTORE_ITERATIONS,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext))
  };
}

export async function decryptSecrets(blob, pin, subtle) {
  const api = subtleOrThrow(subtle);
  const validPin = validatePin(pin);
  if (!blob || blob.v !== 1 || !blob.salt || !blob.iv || !blob.ciphertext) {
    throw new Error('Stored PIN protection data could not be read.');
  }
  const iterations = Number(blob.iterations);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 5_000_000) {
    throw new Error('Stored PIN protection data could not be read.');
  }
  const key = await deriveKey(validPin, fromBase64(blob.salt), iterations, api);
  let plaintext;
  try {
    plaintext = await api.decrypt(
      { name: 'AES-GCM', iv: fromBase64(blob.iv) }, key, fromBase64(blob.ciphertext));
  } catch {
    throw new Error('Wrong PIN. The demo keys stay locked.');
  }
  const secrets = JSON.parse(new TextDecoder().decode(plaintext));
  if (!secrets || typeof secrets !== 'object') {
    throw new Error('Stored PIN protection data could not be read.');
  }
  return secrets;
}
