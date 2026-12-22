/**
 * Zero-dependency RFC 4880 / RFC 9580 OpenPGP v4 Ed25519 signer for Cloudflare Workers.
 *
 * Uses native WebCrypto `Ed25519` + `SHA-256` to produce:
 *   - Detached ASCII-armored signatures (`Release.gpg`, `repomd.xml.asc`)
 *   - Cleartext signed messages (`InRelease` for Debian/Ubuntu APT)
 */

import { concatBytes, decodeBase64Bytes, encodeBase64Bytes } from './tar-gzip.ts';

const encoder = new TextEncoder();

// RFC 8410 Ed25519 PKCS#8 DER prefix (16 bytes) preceding the 32-byte raw seed
const ED25519_PKCS8_PREFIX = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06,
  0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

const CRC24_INIT = 0xb704ce;
const CRC24_POLY = 0x1864cfb;

function parseHexBytes(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error('Invalid hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function encodeUint32BE(val: number): Uint8Array {
  const v = val >>> 0;
  return new Uint8Array([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
}

function encodeUint16BE(val: number): Uint8Array {
  return new Uint8Array([(val >>> 8) & 0xff, val & 0xff]);
}

/** Encodes a big-endian unsigned integer as an OpenPGP MPI (RFC 4880 §3.2). */
function encodeMpi(raw: Uint8Array): Uint8Array {
  let start = 0;
  while (start < raw.length && raw[start] === 0) {
    start++;
  }
  if (start === raw.length) {
    return new Uint8Array([0, 0]);
  }
  const trimmed = raw.subarray(start);
  const lead = trimmed[0];
  let leadBits = 0;
  for (let b = lead; b > 0; b >>>= 1) {
    leadBits++;
  }
  const bitLen = (trimmed.length - 1) * 8 + leadBits;
  const out = new Uint8Array(2 + trimmed.length);
  out[0] = (bitLen >>> 8) & 0xff;
  out[1] = bitLen & 0xff;
  out.set(trimmed, 2);
  return out;
}

function encodeNewPacketHeader(tag: number, bodyLen: number): Uint8Array {
  const firstByte = 0xc0 | (tag & 0x3f);
  if (bodyLen < 192) {
    return new Uint8Array([firstByte, bodyLen]);
  }
  if (bodyLen <= 8383) {
    const adjusted = bodyLen - 192;
    return new Uint8Array([firstByte, ((adjusted >>> 8) & 0xff) + 192, adjusted & 0xff]);
  }
  return concatBytes([new Uint8Array([firstByte, 0xff]), encodeUint32BE(bodyLen)]);
}

export function crc24(data: Uint8Array): number {
  let crc = CRC24_INIT;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 16;
    for (let bit = 0; bit < 8; bit++) {
      crc <<= 1;
      if (crc & 0x1000000) {
        crc ^= CRC24_POLY;
      }
    }
  }
  return crc & 0xffffff;
}

function wrapLines(b64: string, width = 64): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += width) {
    lines.push(b64.slice(i, i + width));
  }
  return lines.join('\n');
}

export function armorOpenPgpSignature(packetBytes: Uint8Array): string {
  const crc = crc24(packetBytes);
  const crcBytes = new Uint8Array([(crc >>> 16) & 0xff, (crc >>> 8) & 0xff, crc & 0xff]);
  const body = wrapLines(encodeBase64Bytes(packetBytes), 64);
  const checksum = encodeBase64Bytes(crcBytes);
  return `-----BEGIN PGP SIGNATURE-----\n\n${body}\n=${checksum}\n-----END PGP SIGNATURE-----\n`;
}

async function importEd25519Key(seedB64: string): Promise<CryptoKey> {
  const seed = decodeBase64Bytes(seedB64);
  if (seed.length !== 32) {
    throw new Error(`Invalid Ed25519 seed length: expected 32 bytes, got ${seed.length}`);
  }
  const pkcs8 = concatBytes([ED25519_PKCS8_PREFIX, seed], 48);
  return crypto.subtle.importKey('pkcs8', pkcs8, 'Ed25519', false, ['sign']);
}

async function createEd25519SignaturePacket(
  data: Uint8Array,
  sigType: 0x00 | 0x01,
  seedB64: string,
  fingerprintHex: string,
  createdUnixSec: number
): Promise<Uint8Array> {
  const fpr = parseHexBytes(fingerprintHex);
  if (fpr.length !== 20) {
    throw new Error(`Invalid v4 OpenPGP fingerprint length: expected 20 bytes, got ${fpr.length}`);
  }

  // Hashed subpackets:
  //   1) Issuer Fingerprint (type 33): [len=22, type=33, version=4, ...fpr20]
  //   2) Signature Creation Time (type 2): [len=5, type=2, uint32be(created)]
  const issuerFprSub = concatBytes([new Uint8Array([22, 33, 4]), fpr]);
  const createdSub = concatBytes([new Uint8Array([5, 2]), encodeUint32BE(createdUnixSec)]);
  const hashedSubpackets = concatBytes([issuerFprSub, createdSub]);

  // Signed header: v4, sigType, pubAlgo=22 (EdDSA), hashAlgo=8 (SHA-256), hashedLen, hashedSubpackets
  const signedHeader = concatBytes([
    new Uint8Array([4, sigType, 22, 8]),
    encodeUint16BE(hashedSubpackets.length),
    hashedSubpackets,
  ]);

  // RFC 4880 §5.2.4 trailer: 0x04, 0xFF, uint32be(signedHeader.length)
  const trailer = concatBytes([new Uint8Array([0x04, 0xff]), encodeUint32BE(signedHeader.length)]);

  const digestBuf = await crypto.subtle.digest(
    'SHA-256',
    concatBytes([data, signedHeader, trailer])
  );
  const digest = new Uint8Array(digestBuf);

  // OpenPGP EdDSA signs the 32-byte hash digest directly -> 64-byte (R || S)
  const key = await importEd25519Key(seedB64);
  const sigBuf = await crypto.subtle.sign('Ed25519', key, digest);
  const sig = new Uint8Array(sigBuf);
  if (sig.length !== 64) {
    throw new Error(`Unexpected Ed25519 signature length: ${sig.length}`);
  }

  // Unhashed subpacket: Issuer Key ID (type 16, last 8 bytes of v4 fingerprint)
  const issuerKeyIdSub = concatBytes([new Uint8Array([9, 16]), fpr.subarray(12, 20)]);

  const packetBody = concatBytes([
    signedHeader,
    encodeUint16BE(issuerKeyIdSub.length),
    issuerKeyIdSub,
    digest.subarray(0, 2),
    encodeMpi(sig.subarray(0, 32)),
    encodeMpi(sig.subarray(32, 64)),
  ]);

  return concatBytes([encodeNewPacketHeader(2, packetBody.length), packetBody]);
}

/**
 * Produces an ASCII-armored detached OpenPGP signature (`Release.gpg`, `repomd.xml.asc`).
 */
export async function signDetachedArmored(
  data: Uint8Array,
  seedB64: string,
  fingerprintHex: string,
  createdUnixSec = Math.floor(Date.now() / 1000)
): Promise<string> {
  const packet = await createEd25519SignaturePacket(
    data,
    0x00,
    seedB64,
    fingerprintHex,
    createdUnixSec
  );
  return armorOpenPgpSignature(packet);
}

/**
 * Produces an RFC 4880 §7 Cleartext Signed Message (`InRelease` for APT).
 */
export async function signCleartext(
  text: string,
  seedB64: string,
  fingerprintHex: string,
  createdUnixSec = Math.floor(Date.now() / 1000)
): Promise<string> {
  // Normalize to LF and strip trailing newline if any so the separator newline before
  // `-----BEGIN PGP SIGNATURE-----` is cleanly excluded from the signed canonical text.
  const normalized = text.replace(/\r\n/g, '\n').replace(/\n$/, '');
  const rawLines = normalized.split('\n');

  // RFC 4880 §7.1: trim trailing whitespace (SP/HTAB) per line and join with CRLF for hashing
  const canonicalLines = rawLines.map((line) => line.replace(/[ \t]+$/, ''));
  const canonicalBytes = encoder.encode(canonicalLines.join('\r\n'));

  // RFC 4880 §7.1: dash-escape lines beginning with '-'
  const escapedText = rawLines
    .map((line) => (line.startsWith('-') ? `- ${line}` : line))
    .join('\n');

  const packet = await createEd25519SignaturePacket(
    canonicalBytes,
    0x01,
    seedB64,
    fingerprintHex,
    createdUnixSec
  );
  const armor = armorOpenPgpSignature(packet);

  return `-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA256\n\n${escapedText}\n${armor}`;
}
