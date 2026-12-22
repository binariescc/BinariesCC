export interface TarEntry {
  name: string;
  type: 'dir' | 'file';
  data?: Uint8Array;
  mtime: number;
}

export interface BuildTarOptions {
  /**
   * Alpine APK v2 signature tar streams omit the trailing 1024-byte zero EOF block
   * (equivalent to `abuild-tar --cut`) so `apk-tools` concatenates the signature and
   * control/index gzip streams cleanly.
   */
  omitEofTrailer?: boolean;
}

const encoder = new TextEncoder();

function writeAscii(target: Uint8Array, offset: number, str: string, maxLen: number): void {
  const bytes = encoder.encode(str);
  const len = Math.min(bytes.length, maxLen);
  target.set(bytes.subarray(0, len), offset);
}

function writeOctal(target: Uint8Array, offset: number, value: number, width: number): void {
  const safe = Math.max(0, Math.floor(value));
  const oct = safe.toString(8).padStart(width - 1, '0');
  writeAscii(target, offset, oct.slice(-(width - 1)), width - 1);
  target[offset + width - 1] = 0;
}

function encodeTarHeader(entry: TarEntry): Uint8Array {
  const header = new Uint8Array(512);
  const nameBytes = encoder.encode(entry.name);

  if (nameBytes.length <= 100) {
    header.set(nameBytes, 0);
  } else {
    // Split POSIX ustar path into prefix (<=155) and non-empty name (<=100) at a slash boundary.
    // For trailing-slash directory entries, search before the final slash so `name` is never empty.
    const maxSearchIdx = entry.name.endsWith('/')
      ? Math.min(155, entry.name.length - 2)
      : 155;
    const splitIdx = entry.name.lastIndexOf('/', maxSearchIdx);
    const tail = splitIdx > 0 ? entry.name.slice(splitIdx + 1) : '';
    const head = splitIdx > 0 ? entry.name.slice(0, splitIdx) : '';
    if (
      splitIdx <= 0 ||
      tail.length === 0 ||
      encoder.encode(head).length > 155 ||
      encoder.encode(tail).length > 100
    ) {
      throw new Error(`Tar entry path too long for ustar: ${entry.name}`);
    }
    writeAscii(header, 345, head, 155);
    writeAscii(header, 0, tail, 100);
  }

  const mode = entry.type === 'dir' ? 0o755 : 0o644;
  const size = entry.type === 'file' ? (entry.data?.length ?? 0) : 0;

  writeOctal(header, 100, mode, 8);
  writeOctal(header, 108, 0, 8); // uid
  writeOctal(header, 116, 0, 8); // gid
  writeOctal(header, 124, size, 12);
  writeOctal(header, 136, entry.mtime || 1700000000, 12);

  // Fill checksum field with ASCII spaces prior to summing
  header.fill(0x20, 148, 156);

  header[156] = entry.type === 'dir' ? 0x35 : 0x30; // '5' dir, '0' file
  writeAscii(header, 257, 'ustar', 6);
  header[262] = 0;
  writeAscii(header, 263, '00', 2);
  writeAscii(header, 265, 'root', 32);
  writeAscii(header, 297, 'root', 32);
  writeOctal(header, 329, 0, 8); // devmajor
  writeOctal(header, 337, 0, 8); // devminor

  let checksum = 0;
  for (let i = 0; i < 512; i++) {
    checksum += header[i];
  }
  const chkStr = checksum.toString(8).padStart(6, '0');
  writeAscii(header, 148, chkStr, 6);
  header[154] = 0;
  header[155] = 0x20;

  return header;
}

export function buildUstarTar(
  entries: readonly TarEntry[],
  options: BuildTarOptions = {}
): Uint8Array {
  const chunks: Uint8Array[] = [];
  let totalSize = 0;

  for (const entry of entries) {
    const header = encodeTarHeader(entry);
    chunks.push(header);
    totalSize += 512;

    if (entry.type === 'file' && entry.data && entry.data.length > 0) {
      chunks.push(entry.data);
      totalSize += entry.data.length;
      const rem = entry.data.length % 512;
      if (rem !== 0) {
        const pad = new Uint8Array(512 - rem);
        chunks.push(pad);
        totalSize += pad.length;
      }
    }
  }

  if (!options.omitEofTrailer) {
    // Standard tar EOF trailer: two 512-byte zero blocks
    const trailer = new Uint8Array(1024);
    chunks.push(trailer);
    totalSize += trailer.length;
  }

  return concatBytes(chunks, totalSize);
}

export function concatBytes(chunks: readonly Uint8Array[], knownTotal?: number): Uint8Array {
  const total = knownTotal ?? chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export async function gzipBytes(input: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  const writePromise = writer.write(input).then(() => writer.close());

  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  await writePromise;

  return concatBytes(chunks, total);
}

export function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function encodeBase64Bytes(bytes: Uint8Array): string {
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    bin += String.fromCharCode(...sub);
  }
  return btoa(bin);
}

export async function digestHex(
  algo: 'SHA-256' | 'SHA-512',
  data: Uint8Array
): Promise<string> {
  const buf = await crypto.subtle.digest(algo, data);
  const bytes = new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}
