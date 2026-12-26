import "server-only";

import { z } from "zod";
import { getTextConnection } from "@/lib/admin/ai-settings";
import { resolvePromptSystem, resolvePromptTimeoutMs } from "@/lib/ai/prompts";
import { requestJson } from "@/lib/ai/json-chat";
import type { DraftCharacterRole } from "@/lib/draft-characters";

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
  })),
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
  const byName = new Map<string, RecognizedStoryCharacter>();
  const push = (character: RecognizedStoryCharacter) => {
    const name = character.name.trim();
    if (!name) return;
    const existing = byName.get(name);
    if (!existing) {
      byName.set(name, { ...character, name, pages: [...new Set(character.pages)] });
      return;
    }
    existing.pages = [...new Set([...existing.pages, ...character.pages])].sort((a, b) => a - b);
    if (character.appearance.length > existing.appearance.length) existing.appearance = character.appearance;
    if (existing.role === "other" && character.role !== "other") existing.role = character.role;
  };
  for (const character of characters) {
    const parts = COMPOUND_CAST_NAMES[character.name.trim()];
    if (parts) {
      for (const part of parts) push({ ...character, name: part });
    } else {
      push(character);
    }
  }
  return [...byName.values()];
}

const PAGE_BATCH_SIZE = 8;

export async function recognizeStoryCharacters(
  storyText: string,
  options: { signal?: AbortSignal; pageTexts?: string[] } = {},
): Promise<RecognizedStoryCharacter[]> {
  const connection = getTextConnection();
  const recognize = (content: string) => requestJson({
    // No max_tokens unless the console sets one: the model's own ceiling applies.
    connection,
    name: "story_characters",
    timeoutMs: resolvePromptTimeoutMs("story_characters"),
    signal: options.signal,
    messages: [
      { role: "system", content: resolvePromptSystem("story_characters") },
      { role: "user", content },
    ],
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["characters"],
      properties: {
        characters: {
          type: "array",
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

  const pageTexts = options.pageTexts;
  if (!pageTexts?.length || pageTexts.length <= PAGE_BATCH_SIZE) {
    const result = await recognize(pageTexts?.length
      ? pageTexts.map((text, index) => `第 ${index + 1} 页：\n${text}`).join("\n\n")
      : storyText);
    return normalizeRecognizedCharacters(result.characters);
  }

  const characters: RecognizedStoryCharacter[] = [];
  for (let start = 0; start < pageTexts.length; start += PAGE_BATCH_SIZE) {
    // Keep the original page numbers so independently recognized batches merge directly.
    const content = pageTexts.slice(start, start + PAGE_BATCH_SIZE)
      .map((text, index) => `第 ${start + index + 1} 页：\n${text}`).join("\n\n");
    const result = await recognize(content);
    characters.push(...result.characters);
  }
  return normalizeRecognizedCharacters(characters);
}
