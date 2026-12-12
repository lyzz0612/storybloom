import { describe, expect, it } from "vitest";
import {
  buildBookArchiveFileName,
  bookAssetName,
  type BookPageKind,
} from "@/lib/books/book-model";
import { createZip, crc32 } from "@/lib/books/zip";

type ParsedEntry = {
  name: string;
  flags: number;
  crc: number;
  data: Buffer;
};

/** Minimal reader for the subset of ZIP this project writes (STORE method). */
function readZip(buffer: Buffer) {
  const endOffset = buffer.length - 22;
  expect(buffer.readUInt32LE(endOffset)).toBe(0x06054b50);
  const count = buffer.readUInt16LE(endOffset + 10);
  let pointer = buffer.readUInt32LE(endOffset + 16);
  const entries: ParsedEntry[] = [];

  for (let index = 0; index < count; index += 1) {
    expect(buffer.readUInt32LE(pointer)).toBe(0x02014b50);
    const flags = buffer.readUInt16LE(pointer + 8);
    const crc = buffer.readUInt32LE(pointer + 16);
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
    entries.push({
      name,
      flags,
      crc,
      data: buffer.subarray(dataStart, dataStart + size),
    });

    pointer += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

describe("book zip archive", () => {
  it("writes every entry with a UTF-8 name and a valid CRC", () => {
    const cover = Buffer.from("cover-bytes");
    const story = Buffer.from("小满学系鞋带", "utf8");
    const archive = createZip([
      { name: "cover.webp", data: cover },
      { name: "story.txt", data: story },
    ]);

    const entries = readZip(archive);
    expect(entries.map((entry) => entry.name)).toEqual([
      "cover.webp",
      "story.txt",
    ]);
    expect(entries[0].data.equals(cover)).toBe(true);
    expect(entries[1].data.equals(story)).toBe(true);
    entries.forEach((entry) => {
      expect(entry.flags & 0x0800).toBe(0x0800);
      expect(entry.crc).toBe(crc32(entry.data));
    });
  });

  it("keeps the published book's asset names and reading order", () => {
    const pages: Array<{ kind: BookPageKind; page: number }> = [
      { kind: "cover", page: 0 },
      { kind: "inner", page: 1 },
      { kind: "inner", page: 12 },
      { kind: "back", page: 13 },
    ];
    const names = pages.map((page) => bookAssetName(page));

    expect(names).toEqual([
      "cover.webp",
      "page-01.webp",
      "page-12.webp",
      "back.webp",
    ]);
    const archive = createZip(
      names.map((name) => ({ name, data: Buffer.from(name) })),
    );
    expect(readZip(archive).map((entry) => entry.name)).toEqual(names);
  });

  it("computes the standard CRC32 check value", () => {
    expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926);
  });

  it("rejects unsafe or duplicate entry names", () => {
    expect(() =>
      createZip([{ name: "../story.txt", data: Buffer.from("x") }]),
    ).toThrow(/not allowed/);
    expect(() =>
      createZip([{ name: "/story.txt", data: Buffer.from("x") }]),
    ).toThrow(/relative/);
    expect(() =>
      createZip([
        { name: "story.txt", data: Buffer.from("a") },
        { name: "story.txt", data: Buffer.from("b") },
      ]),
    ).toThrow(/Duplicate/);
  });
});

describe("book archive file name", () => {
  it("keeps a readable title and strips forbidden characters", () => {
    const name = buildBookArchiveFileName({
      id: "book-1",
      title: "小满/鞋带: 修订?",
    });
    expect(name.endsWith(".zip")).toBe(true);
    expect(name).not.toMatch(/[\\/:*?"<>|]/);
    expect(name).toContain("小满");
  });

  it("falls back to the book id when the title is empty", () => {
    expect(buildBookArchiveFileName({ id: "book-1", title: "   " })).toBe(
      "book-book-1.zip",
    );
  });
});
