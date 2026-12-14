import { getAuthenticatedUser } from "@/lib/auth/session";
import { getDatabase, nowIso } from "@/lib/db/sqlite";
import { z } from "zod";

const headers = { "Cache-Control": "private, no-store" };
const error = (message: string, status: number) => Response.json({ error: message }, { status, headers });
const input = z.object({ bookId: z.string().min(1).max(128), page: z.number().int().min(0) });

export async function GET(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) return error("请先登录", 401);
  const rows = getDatabase().prepare(`SELECT p.content_id AS bookId, p.last_page AS page,
      p.progress_percent AS percent, p.completed_at AS completed, p.updated_at AS updatedAt
    FROM reading_progress p INNER JOIN books b ON b.id=p.content_id AND b.user_id=p.user_id
    WHERE p.user_id=? AND p.content_type='book' ORDER BY p.updated_at DESC`).all(user.id) as
    Array<{ bookId: string; page: number; percent: number; completed: string | null; updatedAt: string }>;
  return Response.json({ progress: rows.map(row => ({ ...row, completed: !!row.completed })) }, { headers });
}

export async function PUT(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) return error("请先登录", 401);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("无效的阅读位置", 400);
  const { bookId, page } = parsed.data;
  const db = getDatabase();
  const book = db.prepare("SELECT page_count FROM books WHERE id=? AND user_id=?").get(bookId, user.id) as { page_count: number } | undefined;
  if (!book) return error("绘本不存在", 404);
  const last = book.page_count + 1;
  if (page > last) return error("页码超出范围", 400);
  const now = nowIso();
  db.prepare(`INSERT INTO reading_progress(user_id,content_type,content_id,progress_percent,last_page,completed_at,updated_at)
    VALUES (?, 'book', ?, ?, ?, ?, ?) ON CONFLICT(user_id,content_type,content_id) DO UPDATE SET
    progress_percent=excluded.progress_percent,last_page=excluded.last_page,
    completed_at=excluded.completed_at,updated_at=excluded.updated_at`)
    .run(user.id, bookId, Math.round(100 * page / last), page, page === last ? now : null, now);
  return Response.json({ ok: true }, { headers });
}
