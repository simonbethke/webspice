/**
 * Zip-Reader für die Nutzer-Symbolbibliothek (Task 15, docs
 * „Nutzer-Symbolbibliothek (Web)").
 *
 * Klassisches Zip, im Browser entpackt — **ohne neue npm-Abhängigkeit**:
 * `EOCD` + `Central Directory` werden manuell geparst; Einträge mit
 * Methode 0 (store) oder 8 (deflate) werden über
 * `DecompressionStream('deflate-raw')` entpackt.
 * v1-Grenzen (docs): kein zip64, keine Verschlüsselung, keine Data
 * Descriptors; Einträge mit anderen Methoden (z. B. BZIP2) werden
 * übersprungen und als `unsupported` gezählt.
 *
 * Fehlendes/ungültiges EOCD bzw. defekte Strukturen werfen einen
 * klaren, abfängbaren `Error` (Viewer → bestehendes Fehler-Panel).
 */

export interface ZipEntry {
  /** Pfad des Eintrags im Archiv (`/`-getrennt, Verzeichnisse entfallen). */
  name: string;
  /** Vollständig entpackte Inhalt-Bytes. */
  data: Uint8Array;
}

export interface ZipReadResult {
  /** Nicht-Verzeichnis-Einträge mit Methode 0/8, entpackt. */
  files: ZipEntry[];
  /** Anzahl übersprungener Einträge mit nicht unterstützter Methode. */
  unsupported: number;
}

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const EOCD_SIGNATURE = 0x06054b50;
/** Minimale EOCD-Größe (ohne Comment). */
const EOCD_MIN_SIZE = 22;
/** EOCD-Comment ist in klassischem Zip maximal 65535 Bytes lang. */
const EOCD_COMMENT_MAX = 0xffff;
/** Festgröße des Central-Directory-Headers (bis vor dem Dateinamen). */
const CD_HEADER_SIZE = 46;
/** Festgröße des Local-File-Headers (bis vor dem Dateinamen). */
const LFH_HEADER_SIZE = 30;

const TEXT_DECODER = new TextDecoder('utf-8');

/**
 * Liest ein klassisches Zip-Archiv und liefert die entpackten
 * Datei-Bytes; Verzeichnis-Einträge (`/`-Suffix) entfallen.
 *
 * @throws `Error` mit klarer Meldung bei fehlendem/ungültigem EOCD
 *         oder defekten Struktur-Records (kein Crash/Uncaught).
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

    if (name.endsWith('/')) continue; // Verzeichnis-Eintrag: kein Inhalt
    if (method !== 0 && method !== 8) {
      unsupported += 1; // z. B. BZIP2/Methode 9 → überspringen + zählen (docs)
      continue;
    }
    files.push({ name, data: await readEntry(dv, bytes, localOffset, compressedSize, method) });
  }
  return { files, unsupported };
}

/** Local-File-Header verifizieren, Datenbereich lesen, bei Bedarf entpacken. */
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
 * Deflate-Raw-Stream via `DecompressionStream` entpacken (Methode 8).
 * Chunks werden direkt aus dem `ReadableStream` gelesen, statt über
 * `new Response(stream).arrayBuffer()` — so funktioniert der Entpacker
 * auch in Test-Umgebungen, wo `Response` nur teilweise mocked ist.
 */
async function decompressRaw(raw: Uint8Array): Promise<Uint8Array> {
  try {
    const decompressor = new DecompressionStream('deflate-raw');
    const stream = new Blob([raw]).stream().pipeThrough(decompressor);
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
 * EOCD suchen: Signatur-Scan der letzten (22 + 65535) Bytes
 * (klassisches Zip, max. Comment-Länge). Rückgabe: Offset oder `-1`.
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

/** UTF-8-Dateiname aus dem Record lesen (Grenzen geprüft). */
function decodeName(bytes: Uint8Array, start: number, length: number): string {
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(bytes.byteLength, start + length);
  if (safeEnd <= safeStart) return '';
  return TEXT_DECODER.decode(bytes.subarray(safeStart, safeEnd));
}
