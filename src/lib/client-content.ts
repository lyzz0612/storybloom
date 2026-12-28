import type { Inspiration, InspirationInput } from "@/lib/inspirations/inspiration-model";
import type { StoryText, StoryTextSource } from "@/lib/stories/story-text-model";
import type { DraftRevision, StoryDraftView } from "@/lib/drafts/draft-model";
import type { CreateDraftInput, UpdateDraftInput, listDraftSummaries } from "@/lib/drafts/draft-store";
import type { PublishedBook, BookCategorySummary } from "@/lib/books/book-model";
import type { BookStyleTokens } from "@/lib/book-layout";
import type { BookFontOption } from "@/lib/fonts/font-catalog";

export class ContentError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function contentRequest<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method, credentials: "same-origin", cache: "no-store",
    ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new ContentError(body?.error || "无法读取或保存内容，请稍后重试。", response.status);
  }
  return body;
}

const idPath = encodeURIComponent;
export const inspirations = {
  list: async () => (await contentRequest<{ inspirations: Inspiration[] }>("inspirations")).inspirations,
  get: async (id: string) => (await contentRequest<{ inspiration: Inspiration }>(`inspirations/${idPath(id)}`)).inspiration,
  create: async (data: InspirationInput) => (await contentRequest<{ inspiration: Inspiration }>("inspirations", "POST", data)).inspiration,
  update: async (id: string, data: Partial<InspirationInput>) => (await contentRequest<{ inspiration: Inspiration }>(`inspirations/${idPath(id)}`, "PATCH", data)).inspiration,
  remove: (id: string) => contentRequest(`inspirations/${idPath(id)}`, "DELETE"),
};

export const stories = {
  list: async () => (await contentRequest<{ stories: StoryText[] }>("story-texts")).stories,
  get: async (id: string) => (await contentRequest<{ story: StoryText }>(`story-texts/${idPath(id)}`)).story,
  create: async (data: { text: string; title?: string; source?: StoryTextSource }) => (await contentRequest<{ story: StoryText }>("story-texts", "POST", data)).story,
  update: async (id: string, data: { title?: string; text?: string }) => (await contentRequest<{ story: StoryText }>(`story-texts/${idPath(id)}`, "PATCH", data)).story,
  remove: (id: string) => contentRequest(`story-texts/${idPath(id)}`, "DELETE"),
};

export const drafts = {
  summaries: async () => (await contentRequest<{ drafts: ReturnType<typeof listDraftSummaries> }>("drafts?summary=1")).drafts,
  list: async () => (await contentRequest<{ drafts: StoryDraftView[] }>("drafts")).drafts,
  get: async (id: string) => (await contentRequest<{ draft: StoryDraftView }>(`drafts/${idPath(id)}`)).draft,
  create: async (data: CreateDraftInput) => (await contentRequest<{ draft: StoryDraftView }>("drafts", "POST", data)).draft,
  update: (id: string, data: UpdateDraftInput) => contentRequest<{ ok: true }>(`drafts/${idPath(id)}`, "PATCH", data),
  snapshot: (id: string, data: { label?: string; pin?: boolean } = {}) =>
    contentRequest<{ draft: StoryDraftView; revision: number; created: boolean; duplicateOf?: number }>(
      `drafts/${idPath(id)}/revisions`, "POST", { action: "snapshot", ...data }),
  restore: async (id: string, revision: number) =>
    (await contentRequest<{ draft: StoryDraftView }>(`drafts/${idPath(id)}/revisions`, "POST", { action: "restore", revision })).draft,
  updateRevision: async (id: string, revision: number, data: { label?: string; pinned?: boolean }) =>
    (await contentRequest<{ draft: StoryDraftView }>(`drafts/${idPath(id)}/revisions`, "POST", { action: "update", revision, ...data })).draft,
  deleteRevision: async (id: string, revision: number) =>
    (await contentRequest<{ draft: StoryDraftView }>(`drafts/${idPath(id)}/revisions`, "POST", { action: "delete", revision })).draft,
  getRevision: async (id: string, revision: number) =>
    (await contentRequest<{ revision: DraftRevision }>(`drafts/${idPath(id)}/revisions/${revision}`)).revision,
  remove: (id: string) => contentRequest(`drafts/${idPath(id)}`, "DELETE"),
  fromBook: async (bookId: string) => (await contentRequest<{ draft: StoryDraftView }>("drafts/from-book", "POST", { bookId })).draft,
  publish: async (id: string, target?: { bookId?: string; asNew?: boolean }) =>
    (await contentRequest<{ book: PublishedBook }>(`drafts/${idPath(id)}/publish`, "POST", target ?? {})).book,
};

export const books = {
  list: async () => (await contentRequest<{ books: PublishedBook[] }>("books")).books,
  get: async (id: string) => (await contentRequest<{ book: PublishedBook }>(`books/${idPath(id)}`)).book,
  setPublic: async (id: string, isPublic: boolean) =>
    (await contentRequest<{ book: PublishedBook }>(`books/${idPath(id)}`, "PATCH", { public: isPublic })).book,
  setCategory: async (id: string, categoryId: string | null) =>
    (await contentRequest<{ book: PublishedBook }>(`books/${idPath(id)}`, "PATCH", { categoryId })).book,
  remove: (id: string) => contentRequest(`books/${idPath(id)}`, "DELETE"),
};

export const bookCategories = {
  list: async () => (await contentRequest<{ categories: BookCategorySummary[] }>("book-categories")).categories,
  create: async (name: string) =>
    (await contentRequest<{ category: BookCategorySummary }>("book-categories", "POST", { name })).category,
  rename: async (id: string, name: string) =>
    (await contentRequest<{ category: BookCategorySummary }>(`book-categories/${idPath(id)}`, "PATCH", { name })).category,
  remove: (id: string) => contentRequest(`book-categories/${idPath(id)}`, "DELETE"),
};

export type BookStyleOptions = {
  styles: Array<{ id: string; name: string }>;
  layouts: Array<{ id: string; name: string; tokens: BookStyleTokens }>;
  /** Unified font registry: built-in faces plus admin uploads. */
  fonts: BookFontOption[];
};

export const bookStyles = {
  get: () => contentRequest<BookStyleOptions>("book-styles"),
};
