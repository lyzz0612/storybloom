import { expect } from "vitest";

export type ParsedZipEntry = {
  name: string;
  data: Buffer;
};

/** Minimal reader for the subset of ZIP this project writes (STORE method). */
export function readZip(buffer: Buffer): ParsedZipEntry[] {
  const endOffset = buffer.length - 22;
  expect(buffer.readUInt32LE(endOffset)).toBe(0x06054b50);
  const count = buffer.readUInt16LE(endOffset + 10);
  let pointer = buffer.readUInt32LE(endOffset + 16);
  const entries: ParsedZipEntry[] = [];

  for (let index = 0; index < count; index += 1) {
    expect(buffer.readUInt32LE(pointer)).toBe(0x02014b50);
    const size = buffer.readUInt32LE(pointer + 24);
    const nameLength = buffer.readUInt16LE(pointer + 28);
    const extraLength = buffer.readUInt16LE(pointer + 30);
    const commentLength = buffer.readUInt16LE(pointer + 32);
    const localOffset = buffer.readUInt32LE(pointer + 42);
    const name = buffer
      .subarray(pointer + 46, pointer + 46 + nameLength)
      .toString("utf8");

    expect(buffer.readUInt32LE(localOffset)).toBe(0x04034b50);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    entries.push({ name, data: buffer.subarray(dataStart, dataStart + size) });
    pointer += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}
