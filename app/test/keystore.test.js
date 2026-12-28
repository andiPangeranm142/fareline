import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptSecrets, decryptWithPassphrase, encryptSecrets,
  encryptWithPassphrase, validatePassphrase, validatePin
} from '../src/keystore.js';

const secrets = {
  passengerSecret: 'SDEMO-PASSENGER-SECRET-VALUE',
  gateSecret: 'SDEMO-GATE-SECRET-VALUE',
  deviceSecret: 'SDEMO-DEVICE-SECRET-VALUE'
};

test('PIN keystore round trips and hides plaintext', async () => {
  const blob = await encryptSecrets(secrets, '2468');
  assert.equal(blob.kdf, 'PBKDF2-SHA256');
  assert.equal(blob.cipher, 'AES-GCM-256');
  const stored = JSON.stringify(blob);
  for (const value of Object.values(secrets)) {
    assert.ok(!stored.includes(value), 'ciphertext blob must not contain a secret');
  }
  assert.deepEqual(await decryptSecrets(blob, '2468'), secrets);
});

test('wrong PIN and tampered ciphertext are rejected', async () => {
  const blob = await encryptSecrets(secrets, '135790');
  await assert.rejects(() => decryptSecrets(blob, '135791'), /Wrong PIN/);
  const tampered = { ...blob, ciphertext: Buffer.from('tampered-bytes-here!!').toString('base64') };
  await assert.rejects(() => decryptSecrets(tampered, '135790'), /Wrong PIN/);
  await assert.rejects(() => decryptSecrets({ v: 99 }, '135790'), /could not be read/);
});

test('PIN format is enforced', async () => {
  assert.equal(validatePin('1234'), '1234');
  assert.throws(() => validatePin('123'), /4 to 12 digits/);
  assert.throws(() => validatePin('1234567890123'), /4 to 12 digits/);
  assert.throws(() => validatePin('12ab'), /4 to 12 digits/);
  await assert.rejects(() => encryptSecrets(secrets, 'ab'), /4 to 12 digits/);
});


test('passphrase policy refuses PINs and short or repeated phrases', () => {
  assert.equal(validatePassphrase('correct horse battery staple'), 'correct horse battery staple');
  assert.throws(() => validatePassphrase('2468'), /at least 12 characters/);
  assert.throws(() => validatePassphrase('short one'), /at least 12 characters/);
  assert.throws(() => validatePassphrase('12345678901234'), /only digits/);
  assert.throws(() => validatePassphrase('aaaaaaaaaaaa'), /one repeated character/);
  assert.throws(() => validatePassphrase(''), /at least 12 characters/);
  assert.throws(() => validatePassphrase(undefined), /at least 12 characters/);
});

test('passphrase envelope round trips at 600k iterations and rejects a wrong passphrase', async () => {
  const blob = await encryptWithPassphrase(secrets, 'correct horse battery staple');
  assert.equal(blob.iterations, 600000);
  assert.equal(blob.kdf, 'PBKDF2-SHA256');
  assert.ok(!JSON.stringify(blob).includes(secrets.gateSecret));
  assert.deepEqual(await decryptWithPassphrase(blob, 'correct horse battery staple'), secrets);
  await assert.rejects(
    () => decryptWithPassphrase(blob, 'wrong horse battery staple'), /Wrong backup passphrase/);
  await assert.rejects(() => decryptWithPassphrase(blob, ''), /Enter the backup passphrase/);
});
