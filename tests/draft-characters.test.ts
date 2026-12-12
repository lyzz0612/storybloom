import { describe, expect, it } from "vitest";
import {
  DRAFT_CHARACTER_LIMIT,
  createLibraryDraftCharacter,
  extractCharactersFromStory,
  hasDraftCharacter,
  mergeDraftCharacters,
  type DraftCharacter,
} from "@/lib/draft-characters";

const child: DraftCharacter = {
  id: "char_child",
  name: "小满",
  role: "child",
  source: "story",
};

describe("extractCharactersFromStory", () => {
  it("finds the protagonist and the family members mentioned", () => {
    const characters = extractCharactersFromStory(
      "今天小满和妈妈一起去公园，奶奶也来了。",
    );

    expect(characters.map((character) => character.name)).toEqual([
      "小满",
      "妈妈",
      "奶奶",
    ]);
    expect(characters.map((character) => character.role)).toEqual([
      "child",
      "parent",
      "grandparent",
    ]);
  });

  it("orders family members by first mention", () => {
    const characters = extractCharactersFromStory("爸爸抱着小满，妈妈在旁边拍照。");

    expect(characters.map((character) => character.name)).toEqual(["爸爸", "妈妈"]);
  });

  it("recognises a name that the storyboard split across pages", () => {
    const characters = extractCharactersFromStory(
      "今天小满\n第一次自己系好了鞋带\n，妈妈在旁边看着她笑。",
    );

    expect(characters.map((character) => character.name)).toEqual(["小满", "妈妈"]);
  });

  it("returns nothing when nobody is named", () => {
    expect(extractCharactersFromStory("今天很开心。")).toEqual([]);
    expect(extractCharactersFromStory("   ")).toEqual([]);
  });

  it("never repeats the same name", () => {
    const characters = extractCharactersFromStory("妈妈喊小满，小满跑向妈妈。");

    expect(characters.filter((character) => character.name === "妈妈")).toHaveLength(1);
  });

  it("respects the cast limit", () => {
    const characters = extractCharactersFromStory(
      "妈妈、爸爸、爷爷、奶奶、外公、外婆、哥哥、姐姐都在。",
      { limit: 3 },
    );

    expect(characters).toHaveLength(3);
  });

  it("keeps the default limit", () => {
    const characters = extractCharactersFromStory(
      "妈妈、爸爸、爷爷、奶奶、外公、外婆、哥哥、姐姐都在。",
    );

    expect(characters.length).toBeLessThanOrEqual(DRAFT_CHARACTER_LIMIT);
  });
});

describe("mergeDraftCharacters", () => {
  it("skips names that are already in the cast", () => {
    const merged = mergeDraftCharacters([child], [
      { ...child, id: "char_dup" },
      { id: "char_mom", name: "妈妈", role: "parent", source: "story" },
    ]);

    expect(merged.map((character) => character.name)).toEqual(["小满", "妈妈"]);
  });

  it("skips a library character that is already linked", () => {
    const linked: DraftCharacter = {
      id: "char_lib",
      name: "妈妈",
      role: "parent",
      familyCharacterId: "family_1",
      source: "library",
    };
    const merged = mergeDraftCharacters([linked], [
      {
        id: "char_lib_2",
        name: "妈妈（角色库）",
        role: "parent",
        familyCharacterId: "family_1",
        source: "library",
      },
    ]);

    expect(merged).toHaveLength(1);
  });

  it("stops at the limit", () => {
    const base = Array.from({ length: DRAFT_CHARACTER_LIMIT }, (_, index) => ({
      id: `char_${index}`,
      name: `角色${index}`,
      role: "other" as const,
      source: "manual" as const,
    }));

    expect(
      mergeDraftCharacters(base, [
        { id: "char_extra", name: "新角色", role: "other", source: "manual" },
      ]),
    ).toHaveLength(DRAFT_CHARACTER_LIMIT);
  });
});

describe("createLibraryDraftCharacter", () => {
  it("maps the relationship to a story role", () => {
    const grandma = createLibraryDraftCharacter({
      id: "family_1",
      display_name: "外婆",
      relationship: "外婆",
      kind: "person",
    });
    const sister = createLibraryDraftCharacter({
      id: "family_2",
      display_name: "豆豆",
      relationship: "姐姐",
      kind: "person",
    });
    const dog = createLibraryDraftCharacter({
      id: "family_3",
      display_name: "旺财",
      relationship: "宠物",
      kind: "pet",
    });

    expect(grandma.role).toBe("grandparent");
    expect(sister.role).toBe("sibling");
    expect(dog.role).toBe("pet");
    expect(dog.source).toBe("library");
    expect(dog.familyCharacterId).toBe("family_3");
  });
});

describe("hasDraftCharacter", () => {
  it("ignores spacing and trailing punctuation", () => {
    expect(hasDraftCharacter([child], " 小满，")).toBe(true);
    expect(hasDraftCharacter([child], "小满妈妈")).toBe(false);
  });
});
