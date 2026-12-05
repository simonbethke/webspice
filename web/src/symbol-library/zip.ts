/**
 * Zip reader for the user symbol library (Task 15, docs
 * „Nutzer-Symbolbibliothek (Web)").
 *
 * Classic zip, decompressed in the browser — **without a new npm
 * dependency**: `EOCD` + `Central Directory` are parsed manually;
 * entries with method 0 (store) or 8 (deflate) are decompressed via
 * `DecompressionStream('deflate-raw')`.
 * v1 limits (docs): no zip64, no encryption, no Data Descriptors;
 * entries with other methods (e.g. BZIP2) are skipped and counted
 * as `unsupported`.
 *
 * Missing/invalid EOCD or corrupt structures throw a clear,
 * catchable `Error` (Viewer → existing error panel).
 */

export interface ZipEntry {
  /** Path of the entry in the archive (`/`-separated, directories omitted). */
  name: string;
  /** Fully decompressed content bytes. */
  data: Uint8Array;
}

export interface ZipReadResult {
  /** Non-directory entries with method 0/8, decompressed. */
  files: ZipEntry[];
  /** Number of skipped entries with an unsupported method. */
  unsupported: number;
}

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const EOCD_SIGNATURE = 0x06054b50;
/** Minimal EOCD size (without comment). */
const EOCD_MIN_SIZE = 22;
/** The EOCD comment is at most 65535 bytes long in classic zip. */
const EOCD_COMMENT_MAX = 0xffff;
/** Fixed size of the Central Directory header (up to before the file name). */
const CD_HEADER_SIZE = 46;
/** Fixed size of the Local File header (up to before the file name). */
const LFH_HEADER_SIZE = 30;

const TEXT_DECODER = new TextDecoder('utf-8');

/**
 * Reads a classic zip archive and returns the decompressed file
 * bytes; directory entries (`/` suffix) are omitted.
 *
 * @throws `Error` with a clear message on missing/invalid EOCD
 *         or corrupt structure records (no crash/uncaught).
 */
export async function readZip(bytes: Uint8Array): Promise<ZipReadResult> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocd(dv);
  if (eocdOffset === -1) {
    throw new Error('defekte Zip-Datei: EOCD-Endungs-Record nicht gefunden');
  }
  const entryCount = dv.getUint16(eocdOffset + 10, true);
  const directoryStart = dv.getUint32(eocdOffset + 16, true);
  const directoryEnd = eocdOffset;
  if (directoryStart + CD_HEADER_SIZE > directoryEnd) {
    throw new Error('defekte Zip-Datei: Central Directory außerhalb der Datei');
  }

  const files: ZipEntry[] = [];
  let unsupported = 0;
  let cursor = directoryStart;
  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + CD_HEADER_SIZE > directoryEnd || dv.getUint32(cursor, true) !== CENTRAL_DIRECTORY_SIGNATURE) {
      throw new Error('defekte Zip-Datei: Central Directory unlesbar');
    }
    const method = dv.getUint16(cursor + 10, true);
    const compressedSize = dv.getUint32(cursor + 20, true);
    const nameLength = dv.getUint16(cursor + 28, true);
    const extraLength = dv.getUint16(cursor + 30, true);
    const commentLength = dv.getUint16(cursor + 32, true);
    const localOffset = dv.getUint32(cursor + 42, true);
    const name = decodeName(bytes, cursor + CD_HEADER_SIZE, nameLength);
    cursor += CD_HEADER_SIZE + nameLength + extraLength + commentLength;

    if (name.endsWith('/')) continue; // Directory entry: no content
    if (method !== 0 && method !== 8) {
      unsupported += 1; // e.g. BZIP2/method 9 → skip + count (docs)
      continue;
    }
    files.push({ name, data: await readEntry(dv, bytes, localOffset, compressedSize, method) });
  }
  return { files, unsupported };
}

/** Verify the Local File header, read the data area, decompress if needed. */
async function readEntry(
  dv: DataView,
  bytes: Uint8Array,
  localOffset: number,
  compressedSize: number,
  method: number
): Promise<Uint8Array> {
  if (localOffset + LFH_HEADER_SIZE > bytes.byteLength || dv.getUint32(localOffset, true) !== LOCAL_HEADER_SIGNATURE) {
    throw new Error('defekte Zip-Datei: Local File Header unlesbar');
  }
  const nameLength = dv.getUint16(localOffset + 26, true);
  const extraLength = dv.getUint16(localOffset + 28, true);
  const dataStart = localOffset + LFH_HEADER_SIZE + nameLength + extraLength;
  const dataEnd = dataStart + compressedSize;
  if (dataEnd > bytes.byteLength) {
    throw new Error('defekte Zip-Datei: Eintragsdaten abgeschnitten');
  }
  const raw = bytes.slice(dataStart, dataEnd);
  return method === 8 ? decompressRaw(raw) : raw;
}

/**
 * Decompress a raw deflate stream via `DecompressionStream` (method 8).
 * Chunks are read directly from the `ReadableStream` instead of via
 * `new Response(stream).arrayBuffer()` — this way the decompressor
 * also works in test environments where `Response` is only partially mocked.
 */
async function decompressRaw(raw: Uint8Array): Promise<Uint8Array> {
  try {
    const decompressor = new DecompressionStream('deflate-raw');
    // `new Uint8Array(raw)`: fresh `ArrayBuffer` backend, so that the
    // TS-5.9 type `Uint8Array<ArrayBuffer>` is valid as a `BlobPart`.
    const stream = new Blob([new Uint8Array(raw)]).stream().pipeThrough(decompressor);
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch (err) {
    throw new Error(`defekte Zip-Datei: Entpacken fehlgeschlagen (${String(err)})`);
  }
}

/**
 * Find EOCD: signature scan of the last (22 + 65535) bytes
 * (classic zip, max. comment length). Returns: offset or `-1`.
 */
function findEocd(dv: DataView): number {
  const end = dv.byteLength;
  const first = Math.max(0, end - EOCD_MIN_SIZE - EOCD_COMMENT_MAX);
  for (let i = end - EOCD_MIN_SIZE; i >= first; i -= 1) {
    if (dv.getUint32(i, true) === EOCD_SIGNATURE) {
      return i;
    }
  }
  return -1;
}

/** Read the UTF-8 file name from the record (bounds checked). */
function decodeName(bytes: Uint8Array, start: number, length: number): string {
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(bytes.byteLength, start + length);
  if (safeEnd <= safeStart) return '';
  return TEXT_DECODER.decode(bytes.subarray(safeStart, safeEnd));
}
