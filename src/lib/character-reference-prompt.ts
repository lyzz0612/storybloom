import { STYLE_SPINES } from "@/lib/illustration-style-spines";
import { resolvePromptSystem } from "@/lib/ai/prompts";
import type { DraftCharacterRole } from "@/lib/draft-characters";
import type { IllustrationStyle } from "@/types";

const ROLE_LABELS: Record<DraftCharacterRole, string> = {
  child: "child",
  parent: "parent",
  grandparent: "grandparent",
  sibling: "sibling",
  pet: "pet",
  other: "supporting character",
};

/** Prompt for one draft character's standing reference portrait. */
export function buildCharacterReferencePrompt(input: {
  name: string;
  role: DraftCharacterRole;
  appearance?: string;
  style: IllustrationStyle;
}) {
  const appearance = input.appearance?.trim();
  return resolvePromptSystem("character_reference", {
    name: input.name,
    roleLabel: ROLE_LABELS[input.role],
    appearanceNote: appearance
      ? `Appearance: ${appearance}.`
      : "No specific appearance notes; design a clear, friendly look that fits the role.",
    styleSpine: STYLE_SPINES[input.style] || STYLE_SPINES.watercolor,
  });
}
