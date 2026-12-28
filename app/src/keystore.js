// Optional PIN-encrypted keystore for the demo secrets in this browser,
// plus passphrase encryption for files that leave the device (the gate
// queue backup). Both share the same PBKDF2 + AES-GCM envelope.
//
// Honest boundary: a short numeric PIN has little entropy. PBKDF2 slows
// guessing down, but anyone who copies the encrypted blob can brute force a
// 4 digit PIN offline. This protects against casual access to an unlocked
// phone, not against a determined attacker, and it only encrypts the keys:
// pass, queue and receipt data in local storage stays readable. The demo is
// testnet only either way.
//
// A backup file is different: it is meant to be copied, stored with shift
// records, and moved between phones, so whoever finds it gets unlimited
// offline guesses. That path therefore refuses PINs outright and requires
// a passphrase of at least 12 characters that is not all digits, derived
// with more PBKDF2 iterations. A weak passphrase can still be guessed
// offline; the length floor only rules out the hopeless cases.

export const KEYSTORE_ITERATIONS = 210_000;
export const PASSPHRASE_ITERATIONS = 600_000;
export const PASSPHRASE_MIN_LENGTH = 12;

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

export function validatePassphrase(passphrase) {
  const text = String(passphrase ?? '');
  if (text.length < PASSPHRASE_MIN_LENGTH) {
    throw new Error(
      `Backup passphrase must be at least ${PASSPHRASE_MIN_LENGTH} characters. ` +
      'Use a phrase you can remember, not a short PIN: anyone who finds the backup file can guess offline.');
  }
  if (/^\d+$/.test(text)) {
    throw new Error(
      'Backup passphrase must not be only digits. Use a phrase with letters, not a long PIN.');
  }
  if (/^(.)\1+$/.test(text)) {
    throw new Error('Backup passphrase must not be one repeated character. Use a phrase you can remember.');
  }
  return text;
}

async function deriveKey(secret, salt, iterations, subtle) {
  const material = await subtle.importKey(
    'raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']);
}

function subtleOrThrow(subtle) {
  const api = subtle ?? globalThis.crypto?.subtle;
  if (!api) throw new Error('WebCrypto is not available in this browser, so encryption cannot run here.');
  return api;
}

async function encryptJson(value, secret, iterations, subtle) {
  const api = subtleOrThrow(subtle);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(secret, salt, iterations, api);
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = await api.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return {
    v: 1,
    kdf: 'PBKDF2-SHA256',
    cipher: 'AES-GCM-256',
    iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext))
  };
}

async function decryptJson(blob, secret, subtle, wrongSecretMessage, unreadableMessage = 'Stored PIN protection data could not be read.') {
  const api = subtleOrThrow(subtle);
  if (!blob || blob.v !== 1 || !blob.salt || !blob.iv || !blob.ciphertext) {
    throw new Error(unreadableMessage);
  }
  const iterations = Number(blob.iterations);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 5_000_000) {
    throw new Error(unreadableMessage);
  }
  const key = await deriveKey(secret, fromBase64(blob.salt), iterations, api);
  let plaintext;
  try {
    plaintext = await api.decrypt(
      { name: 'AES-GCM', iv: fromBase64(blob.iv) }, key, fromBase64(blob.ciphertext));
  } catch {
    throw new Error(wrongSecretMessage);
  }
  let value;
  try {
    value = JSON.parse(new TextDecoder().decode(plaintext));
  } catch {
    throw new Error(wrongSecretMessage);
  }
  if (!value || typeof value !== 'object') {
    throw new Error(unreadableMessage);
  }
  return value;
}

export async function encryptSecrets(secrets, pin, subtle) {
  return encryptJson(secrets, validatePin(pin), KEYSTORE_ITERATIONS, subtle);
}

export async function decryptSecrets(blob, pin, subtle) {
  return decryptJson(blob, validatePin(pin), subtle, 'Wrong PIN. The demo keys stay locked.');
}

export async function encryptWithPassphrase(value, passphrase, subtle) {
  return encryptJson(value, validatePassphrase(passphrase), PASSPHRASE_ITERATIONS, subtle);
}

export async function decryptWithPassphrase(blob, passphrase, subtle) {
  // Any passphrase may be tried on import, even one the current policy
  // would refuse to create, so a backup made under older rules still opens.
  // Only an empty passphrase is rejected here; a wrong one fails AES-GCM.
  const text = String(passphrase ?? '');
  if (!text) {
    throw new Error('Enter the backup passphrase first, then choose the backup file again.');
  }
  return decryptJson(blob, text, subtle,
    'Wrong backup passphrase, or the backup file is damaged. Nothing was imported.',
    'That encrypted backup could not be read. The file may be incomplete or damaged. Nothing was imported.');
}
