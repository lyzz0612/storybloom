/**
 * Turns one draft page into an illustration prompt. It is deliberately pure so
 * the same text can be unit tested and reused by the API route.
 */
import { STYLE_SPINES } from "@/lib/illustration-style-spines";
import { resolvePromptSystem } from "@/lib/ai/prompts";
import type { DraftCharacterRole } from "@/lib/draft-characters";
import type { IllustrationStyle } from "@/types";

export type DraftIllustrationPageKind = "cover" | "inner" | "back";

export type DraftIllustrationCharacter = {
  name: string;
  role: DraftCharacterRole;
  appearance?: string;
  /** True when a reference image is attached for this character. */
  hasReference?: boolean;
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
  child: "儿童主角",
  parent: "家长",
  grandparent: "祖父母",
  sibling: "兄弟姐妹",
  pet: "宠物",
  other: "配角",
};

const INNER_BEATS = [
  "开场：宽幅全景，交代地点和正在发生的事情",
  "推进：中远景，突出一个清晰动作和可见反应",
  "发展：动态动作镜头，表现角色在场景中的移动",
  "转折：稍近的镜头，突出细微变化、发现或情绪",
  "高潮：最温暖、最有趣或最活跃的时刻，使用生动的肢体语言",
  "收束：更安静的宽幅镜头，表现事情逐渐平静下来",
];

const COVER_BEAT =
  "封面构图：主角置于明确的绘本场景中，展示全身或四分之三身，留出安静的空间放置书名";
const BACK_BEAT =
  "封底构图：安静且已经收束的画面，氛围温暖，不添加新的动作";

const COMPOSITION_RULES =
  "以故事场景为先的构图：准确表现本页事件、环境、道具、动作和情绪。主角通常占画面 25% 至 45%，尽量展示全身或四分之三身。不要重复正面肖像、证件照、自拍或巨大头部特写。";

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
    .map((character) => `${character.name}（${ROLE_LABELS[character.role]}）`)
    .join(", ");
  const referenceNames = characters
    .filter((character) => character.hasReference)
    .map((character) => character.name)
    .join(", ");
  const notes = characters
    .filter((character) => character.appearance?.trim())
    .map((character) => `${character.name}：${character.appearance!.trim()}`)
    .join("；");
  return [
    `角色：${names}。`,
    referenceNames
      ? `已为以下角色附加参考图：${referenceNames}。请让每个角色匹配对应参考图中的脸型、发型、年龄、身体比例和服装。`
      : null,
    "每个角色在整本绘本中保持相同的脸型、发型、年龄、身体比例和服装。",
    notes ? `角色外观备注：${notes}。` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * The picture description and the page text are separate prompt variables; the
 * title is only a fallback so a picture is still produced when both are blank.
 */
export function buildDraftIllustrationPrompt(input: DraftIllustrationPromptInput) {
  const text = input.text.replace(/\s+/g, " ").trim();
  const description = input.description?.replace(/\s+/g, " ").trim() ?? "";
  const scene = description || (text ? "" : input.title.trim());

  return resolvePromptSystem("draft_illustration", {
    descriptionLine: scene ? `画面描述：${scene}` : "",
    textLine: text ? `页面文字：${text}` : "",
    shot: beatFor(input.pageKind, input.page, input.innerPageCount),
    titleLine: input.pageKind === "cover" && input.title.trim()
      ? `封面书名仅供参考：${input.title.trim()}`
      : "",
    castLine: castLine(input.characters) ?? "",
    compositionRules: COMPOSITION_RULES,
    styleSpine: STYLE_SPINES[input.style] || STYLE_SPINES.watercolor,
  });
}
