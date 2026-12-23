import { createHash } from "node:crypto";
import { z } from "zod";

/** Shape of one page's illustration request; stored verbatim as the task payload. */
export const draftIllustrationSchema = z.object({
  draftId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  pageKind: z.enum(["cover", "inner", "back"]),
  page: z.number().int().min(0),
  innerPageCount: z.number().int().min(1),
  title: z.string().max(60).default(""),
  text: z.string().max(4000).default(""),
  description: z.string().max(4000).optional(),
  style: z.string().trim().min(1).max(128),
  characters: z
    .array(
      z.object({
        name: z.string().min(1).max(40),
        role: z.enum(["child", "parent", "grandparent", "sibling", "pet", "other"]),
        appearance: z.string().max(300).optional(),
        familyCharacterId: z.string().uuid().optional(),
        referenceImage: z
          .object({
            bucket: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
            path: z.string().min(1).max(1024),
            source: z.enum(["library", "generated", "uploaded"]),
            version: z.string().regex(/^[0-9a-f]{12}$/).optional(),
          })
          .optional(),
      }),
    )
    .max(6)
    .default([]),
});

export type DraftIllustrationInput = z.infer<typeof draftIllustrationSchema>;

export const DRAFT_ILLUSTRATION_FAILED = "这一页的插画没有生成成功，请稍后再试。";
export const DRAFT_ILLUSTRATION_STALE_WARNING = "页面文字已修改，插画可能与当前内容不符。";
export const DRAFT_ILLUSTRATION_TASK_MISSING = "生成任务已结束或不存在，请重试本页。";
/** Reported rather than hidden when the function budget is exhausted. */
export const DRAFT_ILLUSTRATION_TIMEOUT_MS = 280_000;

/**
 * Fingerprints everything that shapes the picture. A value that changes while
 * the task runs means the result no longer matches the page, which is reported
 * instead of silently attached.
 */
export function hashIllustrationInput(input: DraftIllustrationInput) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        pageKind: input.pageKind,
        page: input.page,
        innerPageCount: input.innerPageCount,
        title: input.title,
        text: input.text,
        description: input.description ?? "",
        style: input.style,
        characters: input.characters,
      }),
    )
    .digest("hex");
}

/** Collapses the whitespace differences the prompt already ignores. */
export function sameIllustrationText(left: string, right: string) {
  return left.replace(/\s+/g, " ").trim() === right.replace(/\s+/g, " ").trim();
}

/**
 * The page-facing part of a stored payload. Used to tell whether a running
 * attempt still describes the page it is drawing, or a version that is gone.
 */
export function illustrationPageContent(payload: string) {
  try {
    const parsed = draftIllustrationSchema.safeParse(JSON.parse(payload));
    if (!parsed.success) return null;
    const { page, pageKind, text, description } = parsed.data;
    return { page, pageKind, text, description: description ?? "" };
  } catch {
    return null;
  }
}
