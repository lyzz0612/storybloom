import { describe, expect, it } from "vitest";
import {
  characterReferenceMediaUrl,
  createLibraryDraftCharacter,
  extractCharactersFromStory,
  hasDraftCharacter,
  mergeDraftCharacters,
  normalizeCharacterReference,
  reconcileDraftCharacters,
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

  it("respects an explicit extraction limit", () => {
    const characters = extractCharactersFromStory(
      "妈妈、爸爸、爷爷、奶奶、外公、外婆、哥哥、姐姐都在。",
      { limit: 3 },
    );

    expect(characters).toHaveLength(3);
  });

  it("allows the full detected cast by default", () => {
    const characters = extractCharactersFromStory(
      "妈妈、爸爸、爷爷、奶奶、外公、外婆、哥哥、姐姐都在。",
    );

    expect(characters).toHaveLength(8);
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

  it("allows more than six characters by default", () => {
    const base = Array.from({ length: 8 }, (_, index) => ({
      id: `char_${index}`,
      name: `角色${index}`,
      role: "other" as const,
      source: "manual" as const,
    }));

    expect(
      mergeDraftCharacters(base, [
        { id: "char_extra", name: "新角色", role: "other", source: "manual" },
      ]),
    ).toHaveLength(9);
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

describe("characterReferenceMediaUrl", () => {
  it("changes the URL when regenerated image bytes change", () => {
    const reference = {
      bucket: "character-references",
      path: "alice/draft_1/char_1.webp",
      source: "generated" as const,
      version: "0123456789ab",
    };

    expect(characterReferenceMediaUrl(reference)).toBe(
      "/api/media/character-references/alice/draft_1/char_1.webp?v=0123456789ab",
    );
    expect(characterReferenceMediaUrl({ ...reference, version: "ba9876543210" })).toBe(
      "/api/media/character-references/alice/draft_1/char_1.webp?v=ba9876543210",
    );
    expect(normalizeCharacterReference(reference)).toEqual(reference);
  });
});

describe("reconcileDraftCharacters", () => {
  it("keeps the configured reference image for a character still in the story", () => {
    const linked: DraftCharacter = {
      ...child,
      familyCharacterId: "family_1",
      referenceImage: { bucket: "family-photos", path: "u/family_1/canonical.webp", source: "library" },
    };
    const next = reconcileDraftCharacters([linked], [
      { id: "new", name: "小满", role: "child", appearance: "新外貌", source: "story" },
      { id: "mom", name: "妈妈", role: "parent", source: "story" },
    ]);

    expect(next.map((character) => character.name)).toEqual(["小满", "妈妈"]);
    expect(next[0]).toEqual({ ...linked, role: "child", appearance: "新外貌", recognizedName: "小满" });
    expect(next[0].referenceImage).toEqual(linked.referenceImage);
    expect(next[0].familyCharacterId).toBe("family_1");
    expect(next[1].name).toBe("妈妈");
  });

  it("matches a renamed story character by the recognized name", () => {
    const renamed: DraftCharacter = {
      ...child,
      name: "满满",
      recognizedName: "小满",
      referenceImage: { bucket: "character-references", path: "alice/draft/char.webp", source: "uploaded" },
    };
    const next = reconcileDraftCharacters([renamed], [
      { id: "new", name: "小满", role: "child", appearance: "短发", source: "story" },
    ]);

    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({
      id: renamed.id,
      name: "满满",
      recognizedName: "小满",
      appearance: "短发",
      referenceImage: renamed.referenceImage,
    });
  });

  it("keeps unmatched manual and library characters", () => {
    const manual: DraftCharacter = { id: "manual", name: "机器人", role: "other", source: "manual" };
    const library: DraftCharacter = { ...child, id: "library", name: "外婆", role: "grandparent", source: "library" };
    const next = reconcileDraftCharacters([child, manual, library], [
      { id: "new", name: "小满", role: "child", source: "story" },
    ]);

    expect(next.map(character => character.id)).toEqual([child.id, manual.id, library.id]);
    expect(next[1]).toEqual(manual);
    expect(next[2]).toEqual(library);
  });

  it("does not cap recognition reconciliation at six", () => {
    const manual: DraftCharacter[] = Array.from({ length: 2 }, (_, index) => ({
      id: `manual_${index}`,
      name: `手动${index}`,
      role: "other",
      source: "manual",
    }));
    const incoming: DraftCharacter[] = Array.from({ length: 8 }, (_, index) => ({
      id: `story_${index}`,
      name: `角色${index}`,
      role: "other",
      source: "story",
    }));

    expect(reconcileDraftCharacters(manual, incoming)).toHaveLength(10);
  });

  it("removes characters that are no longer in the story and dedupes names", () => {
    const next = reconcileDraftCharacters(
      [child, { id: "mom", name: "妈妈", role: "parent", source: "story" }],
      [
        { id: "a", name: "小满", role: "child", source: "story" },
        { id: "b", name: "小满", role: "child", source: "story" },
      ],
    );

    expect(next.map((character) => character.name)).toEqual(["小满"]);
    expect(next[0]).toMatchObject({ id: "char_child", name: "小满", role: "child" });
  });
});
