import { describe, expect, it } from "vitest";
import {
  buildBookR2Folder,
  shortBookId,
  slugifyBookTitle,
} from "@/lib/books/book-r2-path";

const BOOK_ID = "3f8a1c2e-9b7d-4c5a-8e6f-0b1c2d3e4f50";

describe("R2 book folder naming", () => {
  it("combines the story name with the short id so the book is recognizable", () => {
    expect(buildBookR2Folder({ id: BOOK_ID, title: "小船" })).toBe("小船-3f8a1c2e");
    expect(shortBookId(BOOK_ID)).toBe("3f8a1c2e");
    expect(buildBookR2Folder({ id: BOOK_ID, title: "小船" })).not.toContain(BOOK_ID);
  });

  it("keeps CJK titles readable and collapses spaces and punctuation into one dash", () => {
    expect(slugifyBookTitle("  晚安，小熊！ ")).toBe("晚安-小熊");
    expect(slugifyBookTitle("The  Little   Boat")).toBe("the-little-boat");
    expect(slugifyBookTitle("第 2 章：去海边")).toBe("第-2-章-去海边");
  });

  it("falls back to a stable fragment when the title has no letters or digits", () => {
    expect(slugifyBookTitle("!!!")).toBe("book");
    expect(slugifyBookTitle("")).toBe("book");
    expect(buildBookR2Folder({ id: BOOK_ID, title: "🌙🌙" })).toBe("book-3f8a1c2e");
  });

  it("caps the slug so keys stay short", () => {
    expect(slugifyBookTitle("一二三四五六七八九十".repeat(6))).toHaveLength(40);
  });

  it("never emits path separators or dot segments", () => {
    const folder = buildBookR2Folder({ id: BOOK_ID, title: "../../etc/passwd" });
    expect(folder).not.toContain("/");
    expect(folder).not.toContain("\\");
    expect(folder.split("-")[0]).not.toBe(".");
    expect(folder.endsWith("-3f8a1c2e")).toBe(true);
  });

  it("keeps two books with the same title apart and is stable for one book", () => {
    const other = "9d8c7b6a-1111-2222-3333-444455556666";
    expect(buildBookR2Folder({ id: BOOK_ID, title: "小船" })).not.toBe(
      buildBookR2Folder({ id: other, title: "小船" }),
    );
    expect(buildBookR2Folder({ id: BOOK_ID, title: "小船" })).toBe(
      buildBookR2Folder({ id: BOOK_ID, title: "小船" }),
    );
  });
});
