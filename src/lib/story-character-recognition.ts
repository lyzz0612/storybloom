import "server-only";

import { z } from "zod";
import { getTextConnection } from "@/lib/admin/ai-settings";
import { resolvePromptSystem } from "@/lib/ai/prompts";
import { requestJson } from "@/lib/ai/json-chat";
import { DRAFT_CHARACTER_LIMIT, type DraftCharacterRole } from "@/lib/draft-characters";

const roles = [
  "child",
  "parent",
  "grandparent",
  "sibling",
  "pet",
  "other",
] as const satisfies readonly DraftCharacterRole[];

const cast = z.object({
  characters: z.array(z.object({
    name: z.string().trim().min(1).max(40),
    role: z.enum(roles),
    appearance: z.string().trim().max(300),
    pages: z.array(z.number().int().min(1)).max(100),
  })).max(DRAFT_CHARACTER_LIMIT),
});

export type RecognizedStoryCharacter = {
  name: string;
  role: DraftCharacterRole;
  appearance: string;
  /** One-based inner-page numbers; empty when the input has no page structure. */
  pages: number[];
};

/** Collective family words the model sometimes returns as one character. */
const COMPOUND_CAST_NAMES: Record<string, string[]> = {
  爸爸妈妈: ["爸爸", "妈妈"],
  爸妈: ["爸爸", "妈妈"],
  爷爷奶奶: ["爷爷", "奶奶"],
  外公外婆: ["外公", "外婆"],
  哥哥姐姐: ["哥哥", "姐姐"],
  弟弟妹妹: ["弟弟", "妹妹"],
};

export function normalizeRecognizedCharacters(characters: RecognizedStoryCharacter[]): RecognizedStoryCharacter[] {
  const out: RecognizedStoryCharacter[] = [];
  const seen = new Set<string>();
  const push = (character: RecognizedStoryCharacter) => {
    const name = character.name.trim();
    if (!name || seen.has(name) || out.length >= DRAFT_CHARACTER_LIMIT) return;
    seen.add(name);
    out.push({ ...character, name, pages: [...new Set(character.pages)] });
  };
  for (const character of characters) {
    const parts = COMPOUND_CAST_NAMES[character.name.trim()];
    if (parts) {
      for (const part of parts) push({ ...character, name: part });
    } else {
      push(character);
    }
  }
  return out;
}

export async function recognizeStoryCharacters(
  storyText: string,
  options: { signal?: AbortSignal; pageTexts?: string[] } = {},
): Promise<RecognizedStoryCharacter[]> {
  const connection = getTextConnection();
  const result = await requestJson({
    // No max_tokens unless the console sets one: the model's own ceiling applies.
    connection,
    name: "story_characters",
    timeoutMs: 75_000,
    signal: options.signal,
    messages: [
      { role: "system", content: resolvePromptSystem("story_characters") },
      { role: "user", content: options.pageTexts?.length
        ? options.pageTexts.map((text, index) => `第 ${index + 1} 页：\n${text}`).join("\n\n")
        : storyText },
    ],
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["characters"],
      properties: {
        characters: {
          type: "array",
          maxItems: DRAFT_CHARACTER_LIMIT,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["name", "role", "appearance", "pages"],
            properties: {
              name: { type: "string" },
              role: { type: "string", enum: roles },
              appearance: { type: "string" },
              pages: { type: "array", items: { type: "integer", minimum: 1 } },
            },
          },
        },
      },
    },
    validate: value => cast.parse(value),
  });
  return normalizeRecognizedCharacters(result.characters);
}
