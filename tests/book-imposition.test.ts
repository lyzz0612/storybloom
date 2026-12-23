import { describe, expect, it } from "vitest";
import { imposeBooklet } from "@/lib/books/book-imposition";

/** Reading order of a book whose pages are just their own numbers. */
function sequence(count: number) {
  return Array.from({ length: count }, (_, index) => index + 1);
}

function sides(imposed: ReturnType<typeof imposeBooklet<number>>) {
  return imposed.flatMap(sheet => [
    [sheet.front.left, sheet.front.right],
    [sheet.back.left, sheet.back.right],
  ]);
}

describe("booklet imposition", () => {
  it("keeps the cover and the back cover on the outside of the first sheet", () => {
    const [first] = imposeBooklet(sequence(8));
    // Left binding: folded, the right half of the front face becomes the cover.
    expect(first.front).toEqual({ left: 8, right: 1, rotate: false });
    expect(first.back).toEqual({ left: 2, right: 7, rotate: false });
  });

  it("orders every sheet so the folded stack reads in sequence", () => {
    expect(imposeBooklet(sequence(12)).map(sheet => [
      [sheet.front.left, sheet.front.right],
      [sheet.back.left, sheet.back.right],
    ])).toEqual([
      [[12, 1], [2, 11]],
      [[10, 3], [4, 9]],
      [[8, 5], [6, 7]],
    ]);
  });

  it("pads to a multiple of four before the back cover", () => {
    const imposed = imposeBooklet(sequence(6));
    expect(imposed).toHaveLength(2);
    // The last page stays on the outside; the two fillers sit inside.
    expect(sides(imposed)).toEqual([[6, 1], [2, null], [null, 3], [4, 5]]);
  });

  it("leaves a multiple of four untouched", () => {
    expect(imposeBooklet(sequence(16))).toHaveLength(4);
    expect(sides(imposeBooklet(sequence(16)))).toHaveLength(8);
  });

  it("only turns the back faces when the printer flips on the long edge", () => {
    const short = imposeBooklet(sequence(8), "short");
    const long = imposeBooklet(sequence(8), "long");
    expect(short.map(sheet => sheet.front)).toEqual(long.map(sheet => sheet.front));
    expect(long.map(sheet => sheet.back.rotate)).toEqual([true, true]);
    expect(short.map(sheet => sheet.back.rotate)).toEqual([false, false]);
    // Rotating is a rendering step: the page assignment itself is unchanged.
    expect(long.map(sheet => [sheet.back.left, sheet.back.right])).toEqual([[2, 7], [4, 5]]);
  });
});
