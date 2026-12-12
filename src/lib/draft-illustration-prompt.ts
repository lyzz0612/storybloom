/**
 * Turns one draft page into an illustration prompt. It is deliberately pure so
 * the same text can be unit tested and reused by the API route.
 */
import { STYLE_SPINES } from "@/lib/illustration-style-spines";
import type { DraftCharacterRole } from "@/lib/draft-characters";
import type { IllustrationStyle } from "@/types";

export type DraftIllustrationPageKind = "cover" | "inner" | "back";

export type DraftIllustrationCharacter = {
  name: string;
  role: DraftCharacterRole;
  appearance?: string;
};

export type DraftIllustrationPromptInput = {
  pageKind: DraftIllustrationPageKind;
  /** Cover is 0, inner pages are 1..innerPageCount, the back page comes last. */
  page: number;
  innerPageCount: number;
  title: string;
  text: string;
  description?: string;
  style: IllustrationStyle;
  characters: DraftIllustrationCharacter[];
};

const ROLE_LABELS: Record<DraftCharacterRole, string> = {
  child: "child protagonist",
  parent: "parent",
  grandparent: "grandparent",
  sibling: "sibling",
  pet: "pet",
  other: "supporting character",
};

const INNER_BEATS = [
  "opening beat: wide establishing shot that shows the place and what is happening",
  "next beat: medium-wide shot with one clear action and a visible reaction",
  "development: dynamic action shot, the characters moving through the scene",
  "turn: slightly closer shot on the small change, discovery, or feeling",
  "highlight: the warmest, funniest, or most active moment with expressive body language",
  "winding down: quieter wider shot as the moment settles",
];

const COVER_BEAT =
  "cover composition: the main character inside a clear storybook scene, full or three-quarter body, calm space left for the title";
const BACK_BEAT =
  "closing scene: quiet resolved image with warm atmosphere, no new action";

const COMPOSITION_RULES =
  "Story-first composition: illustrate the exact page event with setting, props, action, and emotion. The main character should occupy 25-45% of the frame with full or three-quarter body visible when possible. Do not repeat a front-facing portrait, passport photo, selfie, or giant head close-up.";

function beatFor(pageKind: DraftIllustrationPageKind, page: number, innerPageCount: number) {
  if (pageKind === "cover") return COVER_BEAT;
  if (pageKind === "back") return BACK_BEAT;
  const ratio =
    innerPageCount <= 1 ? 0 : (Math.max(1, page) - 1) / (innerPageCount - 1);
  const index = Math.min(
    INNER_BEATS.length - 1,
    Math.max(0, Math.round(ratio * (INNER_BEATS.length - 1))),
  );
  return INNER_BEATS[index];
}

function castLine(characters: DraftIllustrationCharacter[]) {
  if (!characters.length) return null;
  const names = characters
    .map((character) => `${character.name} (${ROLE_LABELS[character.role]})`)
    .join(", ");
  const notes = characters
    .filter((character) => character.appearance?.trim())
    .map((character) => `${character.name}: ${character.appearance!.trim()}`)
    .join("; ");
  return [
    `Cast: ${names}.`,
    "Keep the same face, hair, age, body proportions, and clothing for each character across every page of this book.",
    notes ? `Character notes: ${notes}.` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * The page text is the scene; the title is only a fallback so a picture is still
 * produced when the family leaves a page blank.
 */
export function buildDraftIllustrationPrompt(input: DraftIllustrationPromptInput) {
  const scene =
    input.text.replace(/\s+/g, " ").trim() ||
    input.description?.trim() ||
    input.title.trim();

  return [
    scene ? `Scene: ${scene}.` : null,
    `Shot: ${beatFor(input.pageKind, input.page, input.innerPageCount)}.`,
    input.pageKind === "cover" && input.title.trim()
      ? `Book title for context only: ${input.title.trim()}.`
      : null,
    castLine(input.characters),
    COMPOSITION_RULES,
    "No text, letters, captions, logos, or watermark in the image.",
    STYLE_SPINES[input.style] || STYLE_SPINES.watercolor,
  ]
    .filter(Boolean)
    .join(" ");
}
