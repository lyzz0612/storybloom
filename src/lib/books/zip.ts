/**
 * Minimal ZIP writer (STORE method, UTF-8 names).
 *
 * A published book only needs a handful of already-compressed WebP files plus
 * two small text files, so a dependency-free archive keeps the export path
 * simple and deterministic. The archive layout follows the published book
 * directory: `cover.webp`, `page-NN.webp`, `back.webp`, `story.txt`,
 * `characters.json`.
 */
export interface ZipEntry {
  /** Path inside the archive, using forward slashes. */
  name: string;
  data: Uint8Array;
}

const LOCAL_FILE_HEADER = 0x04034b50;
const CENTRAL_DIRECTORY_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const VERSION = 20;
// Bit 11 marks the name as UTF-8, so Chinese titles and asset names survive.
const UTF8_FLAG = 0x0800;
// 1980-01-01 00:00:00, the earliest DOS timestamp. A fixed timestamp keeps
// repeated exports byte-for-byte identical.
const DOS_TIME = 0;
const DOS_DATE = 0x21;
const MAX_UINT32 = 0xffffffff;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (let index = 0; index < data.length; index += 1) {
    crc = CRC_TABLE[(crc ^ data[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function assertEntryName(name: string) {
  if (!name || name.length > 255) {
    throw new Error("ZIP entry name is empty or too long.");
  }
  if (name.includes("\\") || name.startsWith("/") || name.endsWith("/")) {
    throw new Error(`ZIP entry name is not a relative file path: ${name}`);
  }
  if (name.split("/").some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error(`ZIP entry name is not allowed: ${name}`);
  }
}

/**
 * Builds a ZIP archive in memory. Entry order is preserved so callers can keep
 * the book's reading order.
 */
export function createZip(entries: ZipEntry[]): Buffer {
  const seen = new Set<string>();
  const prepared = entries.map((entry) => {
    assertEntryName(entry.name);
    if (seen.has(entry.name)) {
      throw new Error(`Duplicate ZIP entry: ${entry.name}`);
    }
    seen.add(entry.name);
    if (entry.data.byteLength > MAX_UINT32) {
      throw new Error(`ZIP entry is too large: ${entry.name}`);
    }
    const name = Buffer.from(entry.name, "utf8");
    return {
      name,
      data: entry.data,
      crc: crc32(entry.data),
      offset: 0,
    };
  });

  const localParts: Buffer[] = [];
  let offset = 0;
  for (const entry of prepared) {
    entry.offset = offset;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL_FILE_HEADER, 0);
    header.writeUInt16LE(VERSION, 4);
    header.writeUInt16LE(UTF8_FLAG, 6);
    header.writeUInt16LE(0, 8);
    header.writeUInt16LE(DOS_TIME, 10);
    header.writeUInt16LE(DOS_DATE, 12);
    header.writeUInt32LE(entry.crc, 14);
    header.writeUInt32LE(entry.data.byteLength, 18);
    header.writeUInt32LE(entry.data.byteLength, 22);
    header.writeUInt16LE(entry.name.length, 26);
    header.writeUInt16LE(0, 28);
    localParts.push(header, entry.name, Buffer.from(entry.data));
    offset += header.length + entry.name.length + entry.data.byteLength;
  }

  const centralParts: Buffer[] = [];
  let centralSize = 0;
  for (const entry of prepared) {
    const header = Buffer.alloc(46);
    header.writeUInt32LE(CENTRAL_DIRECTORY_HEADER, 0);
    header.writeUInt16LE(VERSION, 4);
    header.writeUInt16LE(VERSION, 6);
    header.writeUInt16LE(UTF8_FLAG, 8);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(DOS_TIME, 12);
    header.writeUInt16LE(DOS_DATE, 14);
    header.writeUInt32LE(entry.crc, 16);
    header.writeUInt32LE(entry.data.byteLength, 20);
    header.writeUInt32LE(entry.data.byteLength, 24);
    header.writeUInt16LE(entry.name.length, 28);
    header.writeUInt16LE(0, 30);
    header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34);
    header.writeUInt16LE(0, 36);
    header.writeUInt32LE(0, 38);
    header.writeUInt32LE(entry.offset, 42);
    centralParts.push(header, entry.name);
    centralSize += header.length + entry.name.length;
  }

  const end = Buffer.alloc(22);
  end.writeUInt32LE(END_OF_CENTRAL_DIRECTORY, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(prepared.length, 8);
  end.writeUInt16LE(prepared.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, end]);
}
