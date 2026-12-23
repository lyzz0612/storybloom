/** Inner pages have to be a multiple of four; there is no upper limit. */
export const STORYBOARD_PAGE_COUNT_MIN = 4;
export const STORYBOARD_PAGE_COUNT_STEP = 4;
export const DEFAULT_STORYBOARD_PAGE_COUNT = 8;

export function isStoryboardPageCount(value: number) {
  return Number.isInteger(value) &&
    value >= STORYBOARD_PAGE_COUNT_MIN &&
    value % STORYBOARD_PAGE_COUNT_STEP === 0;
}

const SENTENCE_PATTERN = /[^。！？!?；;…\n]+[。！？!?；;…]*/g;
const MAX_DESCRIPTION_LENGTH = 60;

function normalizeUnit(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Splits a story into narration units: sentences first, paragraphs as a
 * fallback. Nothing is dropped or reordered, so the joined result always
 * reproduces the source text.
 */
export function splitStoryUnits(text: string) {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];

  return normalized
    .split(/\n+/)
    .flatMap((paragraph) => paragraph.match(SENTENCE_PATTERN) || [paragraph])
    .map(normalizeUnit)
    .filter(Boolean);
}

/**
 * Cuts one over-long unit into pieces that fit the per-page budget. The split
 * prefers punctuation, then whitespace, then a hard character cut so a single
 * long paragraph never collapses into one page.
 */
function cutUnit(unit: string, budget: number) {
  const pieces: string[] = [];
  let rest = unit;

  while (rest.length > budget) {
    const window = rest.slice(0, budget + 1);
    const punctuation = Math.max(
      window.lastIndexOf("，"),
      window.lastIndexOf(","),
      window.lastIndexOf("。"),
      window.lastIndexOf("、"),
    );
    const space = window.lastIndexOf(" ");
    const cutAt =
      punctuation >= Math.floor(budget * 0.5)
        ? punctuation + 1
        : space >= Math.floor(budget * 0.5)
          ? space + 1
          : budget;
    pieces.push(normalizeUnit(rest.slice(0, cutAt)));
    rest = rest.slice(cutAt);
  }

  const tail = normalizeUnit(rest);
  if (tail) pieces.push(tail);
  return pieces;
}

function distributeUnits(units: string[], pageCount: number) {
  const total = units.reduce((sum, unit) => sum + unit.length, 0);
  const budget = Math.max(1, Math.ceil(total / pageCount));
  const pages: string[] = [];
  let rest = [...units];

  for (let page = 0; page < pageCount; page += 1) {
    const pagesLeft = pageCount - page;
    if (pagesLeft === 1) {
      pages.push(rest.join(""));
      break;
    }

    let current = "";
    while (rest.length && current.length < budget) {
      const next = rest[0];
      // Leave at least one unit for every remaining page.
      if (rest.length <= pagesLeft - 1) break;
      if (current && current.length + next.length > budget) break;
      if (!current && next.length > budget) {
        const [head, ...tail] = cutUnit(next, budget);
        current = head;
        rest = [...tail, ...rest.slice(1)];
        break;
      }
      current += next;
      rest.shift();
    }

    pages.push(current);
  }

  return pages.map(normalizeUnit);
}

/**
 * Deterministic, in-memory storyboard split. It never invents or rewrites
 * text: the pages always add up to the original story.
 */
export function splitStoryIntoPages(text: string, pageCount: number) {
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw new Error("storyboard-page-count-invalid");
  }

  const units = splitStoryUnits(text);
  if (!units.length) {
    return Array.from({ length: pageCount }, () => "");
  }

  const pages =
    units.length >= pageCount
      ? distributeUnits(units, pageCount)
      : distributeUnits(
          units.flatMap((unit) =>
            cutUnit(
              unit,
              Math.max(1, Math.ceil(
                units.reduce((sum, item) => sum + item.length, 0) / pageCount,
              )),
            ),
          ),
          pageCount,
        );

  // Guarantee exactly `pageCount` pages even for very short stories.
  while (pages.length < pageCount) pages.push("");
  return pages.slice(0, pageCount);
}

/** A short scene hint for the illustration prompt, derived from the page text. */
export function describeStoryboardPage(text: string) {
  const [first] = splitStoryUnits(text);
  if (!first) return "";
  const sentence = first.replace(/[。！？!?；;…]+$/, "");
  return sentence.length > MAX_DESCRIPTION_LENGTH
    ? `${sentence.slice(0, MAX_DESCRIPTION_LENGTH)}…`
    : sentence;
}
