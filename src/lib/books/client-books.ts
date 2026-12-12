/**
 * Browser-side access to published books. Drafts stay on the device; publishing
 * is the explicit moment they leave it, so every failure is reported instead of
 * silently keeping a local-only copy.
 */
import { createWorkspaceId } from "@/lib/workspace-db";
import {
  currentRevision,
  createDraft,
  saveDraftCharacters,
  saveDraftPages,
  saveDraftStyle,
  type DraftPage,
  type StoryDraft,
} from "@/lib/story-drafts";
import type { DraftCharacter } from "@/lib/draft-characters";
import {
  bookToDraftSeed,
  countBookInnerPages,
  type PublishedBook,
  type PublishedBookCharacter,
} from "@/lib/books/book-model";

export type BookResult<T> =
  | { status: "ok"; value: T }
  | { status: "signed-out" }
  | { status: "missing" }
  | { status: "error"; message: string };

function networkMessage(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : "网络中断，请稍后再试。";
}

export async function listPublishedBooks(
  fetcher: typeof fetch = fetch,
): Promise<BookResult<PublishedBook[]>> {
  try {
    const response = await fetcher("/api/books", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (response.status === 401) return { status: "signed-out" };
    const body = (await response.json().catch(() => null)) as
      | { books?: PublishedBook[]; error?: string }
      | null;
    if (!response.ok || !body?.books) {
      return { status: "error", message: body?.error || "绘本列表读取失败。" };
    }
    return { status: "ok", value: body.books };
  } catch (error) {
    return { status: "error", message: networkMessage(error) };
  }
}

export async function fetchPublishedBook(
  id: string,
  fetcher: typeof fetch = fetch,
): Promise<BookResult<PublishedBook>> {
  try {
    const response = await fetcher(`/api/books/${encodeURIComponent(id)}`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (response.status === 401) return { status: "signed-out" };
    if (response.status === 404) return { status: "missing" };
    const body = (await response.json().catch(() => null)) as
      | { book?: PublishedBook; error?: string }
      | null;
    if (!response.ok || !body?.book) {
      return { status: "error", message: body?.error || "绘本读取失败。" };
    }
    return { status: "ok", value: body.book };
  } catch (error) {
    return { status: "error", message: networkMessage(error) };
  }
}

export function buildPublishBookInput(input: {
  draft: StoryDraft;
  pages: DraftPage[];
  targetBookId?: string;
}) {
  return {
    ...(input.targetBookId ? { bookId: input.targetBookId } : {}),
    title: input.draft.title,
    style: input.draft.style,
    pages: input.pages.map((page) => ({
      kind: page.kind,
      page: page.page,
      text: page.text,
      ...(page.imageUrl ? { imageUrl: page.imageUrl } : {}),
    })),
    characters: input.draft.characters.map(
      (character): PublishedBookCharacter => ({
        name: character.name,
        role: character.role,
        ...(character.appearance ? { appearance: character.appearance } : {}),
        ...(character.familyCharacterId
          ? { familyCharacterId: character.familyCharacterId }
          : {}),
      }),
    ),
  };
}

export async function publishDraft(input: {
  draft: StoryDraft;
  pages: DraftPage[];
  targetBookId?: string;
  fetcher?: typeof fetch;
}): Promise<BookResult<PublishedBook>> {
  if (!countBookInnerPages(input.pages)) {
    return { status: "error", message: "先给绘本分页，再发布。" };
  }

  try {
    const response = await (input.fetcher ?? fetch)("/api/books", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(
        buildPublishBookInput({
          draft: input.draft,
          pages: input.pages,
          targetBookId: input.targetBookId,
        }),
      ),
    });
    if (response.status === 401) return { status: "signed-out" };
    const body = (await response.json().catch(() => null)) as
      | { book?: PublishedBook; error?: string }
      | null;
    if (!response.ok || !body?.book) {
      return {
        status: "error",
        message: body?.error || "发布失败，请稍后再试。",
      };
    }
    return { status: "ok", value: body.book };
  } catch (error) {
    return { status: "error", message: networkMessage(error) };
  }
}

/**
 * Opening a published book to edit it creates a new local draft. The book
 * itself is never mutated: its text, cast, style and existing illustrations are
 * copied into a draft that can be changed and published again.
 */
export async function createDraftFromBook(book: PublishedBook) {
  const seed = bookToDraftSeed(book);
  const draft = await createDraft({
    title: seed.title,
    innerTexts: seed.innerTexts,
    coverText: seed.coverText,
    backText: seed.backText,
  });

  const pages = currentRevision(draft).pages.map((page) => {
    const imageUrl = seed.imagesByPage[page.page];
    return imageUrl
      ? { ...page, imageUrl, imageStatus: "complete" as const }
      : page;
  });
  let next = (await saveDraftPages(draft.id, pages)) ?? draft;

  const characters: DraftCharacter[] = seed.characters.map((character) => ({
    ...character,
    id: createWorkspaceId("char"),
    source: character.familyCharacterId ? "library" : "story",
  }));
  next = (await saveDraftCharacters(draft.id, characters)) ?? next;
  next = (await saveDraftStyle(draft.id, seed.style)) ?? next;
  return next;
}
