import crypto from 'node:crypto';

/**
 * Zero-dependency WebAuthn server verification helpers using Node's native
 * `node:crypto` module (Node 22+).
 *
 * Supports ES256 (COSE alg -7, P-256 ECDSA) and RS256 (COSE alg -257, RSA)
 * credentials whose public key was exported via WebAuthn Level 2
 * `response.getPublicKey()` (standard DER-encoded X.509 SPKI).
 */

export function toBase64Url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString('base64url');
}

export function fromBase64Url(str: string): Buffer {
  return Buffer.from(str, 'base64url');
}

export function generateChallenge(): string {
  return toBase64Url(crypto.randomBytes(32));
}

export function parseAuthData(authData: Buffer): {
  rpIdHash: Buffer;
  flags: number;
  userPresent: boolean;
  userVerified: boolean;
  signCount: number;
} {
  if (authData.length < 37) {
    throw new Error('Invalid authenticatorData length');
  }
  const rpIdHash = authData.subarray(0, 32);
  const flags = authData[32];
  const signCount = authData.readUInt32BE(33);
  return {
    rpIdHash,
    flags,
    userPresent: Boolean(flags & 0x01),
    userVerified: Boolean(flags & 0x04),
    signCount
  };
}

export function verifyClientData(
  clientDataJsonB64: string,
  expectedType: 'webauthn.create' | 'webauthn.get',
  expectedChallenge: string,
  expectedOrigin: string
): Buffer {
  const clientDataBuf = fromBase64Url(clientDataJsonB64);
  let parsed: { type?: string; challenge?: string; origin?: string };
  try {
    parsed = JSON.parse(clientDataBuf.toString('utf8'));
  } catch {
    throw new Error('Malformed clientDataJSON');
  }

  if (parsed.type !== expectedType) {
    throw new Error(`Unexpected WebAuthn type: ${parsed.type}`);
  }
  if (parsed.challenge !== expectedChallenge) {
    throw new Error('WebAuthn challenge mismatch');
  }
  if (parsed.origin !== expectedOrigin) {
    throw new Error(`WebAuthn origin mismatch: expected ${expectedOrigin}, got ${parsed.origin}`);
  }
  return clientDataBuf;
}

export function verifyRpIdHash(rpIdHash: Buffer, expectedRpId: string): void {
  const expectedHash = crypto.createHash('sha256').update(expectedRpId).digest();
  if (!crypto.timingSafeEqual(rpIdHash, expectedHash)) {
    throw new Error('WebAuthn RP ID hash mismatch');
  }
}

export function verifyAssertionSignature(opts: {
  publicKeySpkiB64: string;
  alg: number;
  authenticatorDataB64: string;
  clientDataBuf: Buffer;
  signatureB64: string;
  expectedRpId: string;
}): { signCount: number } {
  const authData = fromBase64Url(opts.authenticatorDataB64);
  const parsed = parseAuthData(authData);

  verifyRpIdHash(parsed.rpIdHash, opts.expectedRpId);
  if (!parsed.userPresent) {
    throw new Error('WebAuthn user presence flag missing');
  }

  if (opts.alg !== -7 && opts.alg !== -257) {
    throw new Error(`Unsupported passkey algorithm: ${opts.alg}`);
  }

  const clientDataHash = crypto.createHash('sha256').update(opts.clientDataBuf).digest();
  const signedPayload = Buffer.concat([authData, clientDataHash]);
  const signature = fromBase64Url(opts.signatureB64);
  const spkiDer = fromBase64Url(opts.publicKeySpkiB64);

  const publicKey = crypto.createPublicKey({
    key: spkiDer,
    format: 'der',
    type: 'spki'
  });

  const ok = crypto.verify('sha256', signedPayload, publicKey, signature);
  if (!ok) {
    throw new Error('Invalid passkey signature');
  }

  return { signCount: parsed.signCount };
}

export function hashDeviceToken(deviceToken: string): string {
  return crypto.createHash('sha256').update(deviceToken).digest('hex');
}

export function hashPin(pin: string): { salt: string; hash: string } {
  if (!/^\d{4}$/.test(pin)) {
    throw new Error('PIN must be exactly 4 digits');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return { salt, hash: derived };
}

export function verifyPin(pin: string, salt: string, expectedHashHex: string): boolean {
  if (!/^\d{4}$/.test(pin) || !salt || !expectedHashHex) return false;
  const derived = crypto.scryptSync(pin, salt, 32);
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}
