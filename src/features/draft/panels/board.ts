import { BOOK_INNER_PAGE_MAX, BOOK_INNER_PAGE_MIN } from "@/lib/books/book-model";
import { createWorkspaceId } from "@/lib/content-id";
import { validBoard, type DraftPage, type GeneratedBoard } from "@/lib/drafts/draft-model";

function renumber(pages: DraftPage[]) {
  return pages.map((item, page) => item.page === page ? item : { ...item, page });
}

export function reorder(pages: DraftPage[], from: number, to: number) {
  if (from === to || pages[from]?.kind !== "inner" || pages[to]?.kind !== "inner") return pages;
  const next = [...pages];
  next.splice(to, 0, ...next.splice(from, 1));
  return renumber(next);
}

export function insertPage(pages: DraftPage[]) {
  const count = pages.length - 2;
  if (count >= BOOK_INNER_PAGE_MAX) return pages;
  const next = [...pages];
  next.splice(count + 1, 0, {
    id: createWorkspaceId("page"), kind: "inner", page: count + 1, text: "", description: "", imageStatus: "empty",
  });
  return renumber(next);
}

export function removePage(pages: DraftPage[], index: number) {
  if (pages.length - 2 <= BOOK_INNER_PAGE_MIN || pages[index]?.kind !== "inner") return pages;
  return renumber(pages.filter((_, i) => i !== index));
}

export function regenerate(pages: DraftPage[], board: GeneratedBoard) {
  if (!validBoard(board, pages.length - 2)) throw new Error("AI 返回的分镜或画面描述不完整，原草稿未修改。");
  return pages.map((item, i) => {
    if (item.kind === "cover") return { ...item, description: board.coverDescription };
    if (item.kind === "back") return { ...item, description: board.backDescription };
    return { ...item, text: board.pages[i - 1], description: board.descriptions[i - 1] };
  });
}
