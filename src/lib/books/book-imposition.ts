/**
 * Saddle-stitch imposition for printing on a plain A4 printer.
 *
 * The printer only knows how to put one PDF page on one sheet, so the fold has
 * to be precomputed: every sheet side carries two A5 pages side by side and the
 * pages are ordered the way a folded stack reads. `sequence` is the print order
 * of the book (cover first, back cover last, derived blanks included), so page 1
 * and the last page always land on the outside of the first sheet.
 *
 * Binding is on the left, which puts the cover on the right half of the front
 * face: the finished booklet opens from the right edge.
 */

/** `long` prints the back faces rotated, for Duplex units that flip on the long edge. */
export type BookletDuplex = "short" | "long";

export type BookletSide<T> = {
  left: T | null;
  right: T | null;
  /** The whole side is turned 180°; the renderer mirrors both axes. */
  rotate: boolean;
};

export type BookletSheet<T> = { front: BookletSide<T>; back: BookletSide<T> };

function at<T>(pages: readonly (T | null)[], pageNumber: number) {
  return pages[pageNumber - 1] ?? null;
}

/**
 * Pads to a multiple of four and returns the sheets from the outside in.
 *
 * Padding goes right before the back cover instead of at the very end, so the
 * back cover keeps the last page number; that is what lets page 1 and the last
 * page share the first sheet.
 */
export function imposeBooklet<T>(
  sequence: readonly T[],
  duplex: BookletDuplex = "short",
): BookletSheet<T>[] {
  if (sequence.length < 2) return [];
  const padded = Math.max(4, Math.ceil(sequence.length / 4) * 4);
  const pages: (T | null)[] = [
    ...sequence.slice(0, -1),
    ...Array.from({ length: padded - sequence.length }, () => null),
    sequence[sequence.length - 1],
  ];

  const sheets: BookletSheet<T>[] = [];
  for (let index = 0; index < padded / 4; index += 1) {
    const outer = padded - index * 2;
    const inner = index * 2 + 2;
    sheets.push({
      front: { left: at(pages, outer), right: at(pages, inner - 1), rotate: false },
      back: { left: at(pages, inner), right: at(pages, outer - 1), rotate: duplex === "long" },
    });
  }
  return sheets;
}
