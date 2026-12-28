import {
  applyDraftPages, currentRevision, pageCharacters,
  type DraftPage, type DraftRevisionBase, type StoryDraft, type StoryDraftView,
} from "@/lib/drafts/draft-model";

export const imageLimit = 2;
export const pageName = (page: Pick<DraftPage, "kind" | "page">) => page.kind === "cover" ? "封面" : page.kind === "back" ? "封底" : `第 ${page.page} 页`;
export const imageLabel = { empty: "待生成", pending: "生成中", complete: "已完成", failed: "失败" };

export function updatePage<T extends { pages: DraftPage[]; revisions: DraftRevisionBase[]; updatedAt: string }>(
  draft: T,
  id: string,
  patch: Partial<DraftPage>,
) {
  const { pages } = currentRevision(draft);
  if (!pages.some(p => p.id === id)) return draft;
  return applyDraftPages(draft, pages.map(p => p.id === id ? { ...p, ...patch } : p));
}

export function unfinishedPages(pages: DraftPage[]) {
  return pages.filter(p => p.imageStatus !== "complete" || !p.imageUrl).map(pageName);
}

export function textChanges(
  before: { pages: DraftPage[] },
  after: { pages: DraftPage[] },
) {
  const previous = before.pages;
  const pages = after.pages;
  if (previous.length !== pages.length || pages.some((p, i) => {
    const old = previous[i];
    return p.id !== old.id || p.imageUrl !== old.imageUrl || p.imageStatus !== old.imageStatus;
  })) return null;
  return pages.filter((p, i) => p.text !== previous[i].text || p.description !== previous[i].description ||
    JSON.stringify(p.characterIds ?? null) !== JSON.stringify(previous[i].characterIds ?? null))
    .map(({ id, text, description, characterIds }) => ({ id, text, description, characterIds }));
}

export function illustrationInput(draft: StoryDraft | StoryDraftView, page: DraftPage) {
  return {
    draftId: draft.id, pageKind: page.kind, page: page.page,
    innerPageCount: currentRevision(draft).pageCount, title: draft.title,
    text: page.text, description: page.description,
    style: draft.style, characters: pageCharacters(draft, page),
  };
}

// Coalesce keystrokes but serialize requests: a slow earlier PATCH cannot undo
// a later edit. Only the explicit revision operations replace local state.
export class SaveQueue<T extends { pages: DraftPage[]; revisions: DraftRevisionBase[]; updatedAt: string }> {
  private pending?: T;
  private saving?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private write: (draft: T) => Promise<void>, private fail: (error: unknown) => void) {}

  schedule(draft: T, delay = 350) {
    this.pending = draft;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush().catch(this.fail); }, delay);
  }

  private async drain() {
    while (this.pending) {
      const draft = this.pending;
      this.pending = undefined;
      try { await this.write(draft); }
      catch (error) {
        this.pending ??= draft;
        throw error;
      }
    }
  }

  flush() {
    clearTimeout(this.timer);
    if (!this.saving) this.saving = this.drain().finally(() => { this.saving = undefined; });
    return this.saving;
  }
}
