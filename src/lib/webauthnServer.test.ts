import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  generateChallenge,
  hashPin,
  toBase64Url,
  verifyAssertionSignature,
  verifyClientData,
  verifyPin
} from './webauthnServer';

describe('webauthnServer', () => {
  it('verifies a valid ES256 WebAuthn assertion and rejects tampering', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const spkiB64 = toBase64Url(publicKey.export({ format: 'der', type: 'spki' }));

    const rpId = 'build-ops-xi.vercel.app';
    const origin = `https://${rpId}`;
    const challenge = generateChallenge();

    const clientDataJson = JSON.stringify({ type: 'webauthn.get', challenge, origin });
    const clientDataB64 = toBase64Url(Buffer.from(clientDataJson, 'utf8'));
    const clientDataBuf = verifyClientData(clientDataB64, 'webauthn.get', challenge, origin);

    const rpIdHash = crypto.createHash('sha256').update(rpId).digest();
    const flags = Buffer.from([0x05]); // UP + UV
    const signCount = Buffer.alloc(4);
    signCount.writeUInt32BE(42, 0);
    const authData = Buffer.concat([rpIdHash, flags, signCount]);
    const authDataB64 = toBase64Url(authData);

    const clientDataHash = crypto.createHash('sha256').update(clientDataBuf).digest();
    const signature = crypto.sign('sha256', Buffer.concat([authData, clientDataHash]), privateKey);

    const verified = verifyAssertionSignature({
      publicKeySpkiB64: spkiB64,
      alg: -7,
      authenticatorDataB64: authDataB64,
      clientDataBuf,
      signatureB64: toBase64Url(signature),
      expectedRpId: rpId
    });
    expect(verified.signCount).toBe(42);

    // Tampered challenge fails
    expect(() =>
      verifyClientData(clientDataB64, 'webauthn.get', 'wrong-challenge', origin)
    ).toThrow(/challenge mismatch/i);

    // Tampered signature fails
    const badSig = Buffer.from(signature);
    badSig[0] ^= 0xff;
    expect(() =>
      verifyAssertionSignature({
        publicKeySpkiB64: spkiB64,
        alg: -7,
        authenticatorDataB64: authDataB64,
        clientDataBuf,
        signatureB64: toBase64Url(badSig),
        expectedRpId: rpId
      })
    ).toThrow(/invalid passkey signature/i);
  });

  it('hashes and verifies 4-digit PINs and rejects invalid formats', () => {
    const { salt, hash } = hashPin('4829');
    expect(verifyPin('4829', salt, hash)).toBe(true);
    expect(verifyPin('0000', salt, hash)).toBe(false);
    expect(verifyPin('482', salt, hash)).toBe(false);
    expect(() => hashPin('12ab')).toThrow(/4 digits/i);
  });
});
