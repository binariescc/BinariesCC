const textEncoder = new TextEncoder();

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Constant-time string comparison via SHA-256 digest equality
 * (avoids leaking secret length through early exit).
 */
export async function constantTimeEqualStrings(a: string, b: string): Promise<boolean> {
  if (!a || !b) return false;
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', textEncoder.encode(a)),
    crypto.subtle.digest('SHA-256', textEncoder.encode(b)),
  ]);
  return constantTimeEqual(new Uint8Array(hashA), new Uint8Array(hashB));
}

/**
 * Verifies `X-Signature-256: sha256=<hex>` against HMAC-SHA256(secret, rawBody)
 * using constant-time byte comparison.
 */
export async function verifyHmacSha256(
  secret: string,
  rawBody: string,
  signatureHeader: string | null
): Promise<boolean> {
  if (!secret || !signatureHeader) return false;
  const trimmed = signatureHeader.trim();
  const hex = trimmed.startsWith('sha256=') ? trimmed.slice(7) : trimmed;
  const provided = hexToBytes(hex);
  if (!provided) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const macBuffer = await crypto.subtle.sign('HMAC', key, textEncoder.encode(rawBody));
  const expected = new Uint8Array(macBuffer);
  return constantTimeEqual(provided, expected);
}
