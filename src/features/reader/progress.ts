import { contentRequest } from "@/lib/client-content";

export type ReadingPosition = {
  bookId: string;
  page: number;
  percent: number;
  completed: boolean;
  updatedAt: string;
};

export async function loadPositions() {
  await pending;
  const { progress } = await contentRequest<{ progress: ReadingPosition[] }>("reading-progress");
  return progress;
}

// Preserve turn order even when the reader immediately goes back to the shelf.
let pending = Promise.resolve();

export function rememberPage(bookId: string, page: number) {
  const write = pending.then(async () => {
    const response = await fetch("/api/reading-progress", {
      method: "PUT", credentials: "same-origin", keepalive: true,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookId, page }),
    });
    if (!response.ok) throw new Error("阅读进度未能保存。");
  });
  pending = write.catch(() => undefined);
  return write;
}
