import "server-only";
import { getDatabase, nowIso } from "@/lib/db/sqlite";

const labels = {
  story_prose: "灵感扩写",
  storybook_board: "故事分镜",
  draft_board: "重新分镜",
  page_description: "画面描述",
  story_characters: "故事角色识别",
  photo_character: "照片角色识别",
  story_text: "绘本故事生成",
  draft_illustration: "草稿插画",
  character_reference: "角色参考形象",
  family_character: "家庭角色形象",
  story_character_anchor: "角色定妆照",
  story_illustration: "故事插画",
};

export function isAuditCategory(value: string): value is keyof typeof labels {
  return Object.prototype.hasOwnProperty.call(labels, value);
}

type AuditInput = {
  category: string; model: string; mode: string; started: number;
  messages: { role: string; content: string | Record<string, unknown>[] }[];
  output: string; error: string | null;
};

export function recordAiCall(call: AuditInput, key: string) {
  if (!isAuditCategory(call.category)) return;
  // Unit tests without an isolated database must never populate the developer's audit.
  if (process.env.NODE_ENV === "test" && !process.env.STORYBLOOM_DB_PATH) return;
  try {
    const clean = (value: string) => {
      const text = key ? value.replaceAll(key, "[密钥已隐藏]") : value;
      return text.replace(/data:[^\s,;]+;base64,[\w+/=-]+/gi, "[媒体已省略]");
    };
    const messages = call.messages.map(({ role, content }) => ({ role, content: clean(
      typeof content === "string" ? content : content.map(part =>
        part.type === "text" && typeof part.text === "string" ? part.text : "[媒体已省略]",
      ).join("\n"),
    ) }));
    const db = getDatabase();
    db.transaction(() => {
      db.prepare(`INSERT INTO ai_audit(category,model,mode,created_at,duration_ms,messages,output,error)
        VALUES(?,?,?,?,?,?,?,?)`).run(call.category, clean(call.model), call.mode, nowIso(),
        Date.now() - call.started, JSON.stringify(messages), clean(call.output), call.error && clean(call.error));
      db.prepare(`DELETE FROM ai_audit WHERE category=? AND id NOT IN
        (SELECT id FROM ai_audit WHERE category=? ORDER BY id DESC LIMIT 10)`).run(call.category, call.category);
    })();
  } catch {
    console.warn("[ai-audit] 无法记录本次模型调用");
  }
}

export function readAiAudit(category: keyof typeof labels) {
  const db = getDatabase();
  const counts = db.prepare("SELECT category, COUNT(*) AS count FROM ai_audit GROUP BY category").all() as
    { category: string; count: number }[];
  const categories = Object.entries(labels).map(([id, label]) => ({
    id, label, count: counts.find(row => row.category === id)?.count ?? 0,
  }));
  const rows = db.prepare(`SELECT id, category, model, mode, created_at AS createdAt, duration_ms AS durationMs,
    messages, output, error FROM ai_audit WHERE category=? ORDER BY id DESC LIMIT 10`).all(category) as
    (Omit<AuditInput, "started" | "messages"> & { id: number; createdAt: string; durationMs: number; messages: string })[];
  return { categories, records: rows.map(row => ({ ...row, messages: JSON.parse(row.messages) })) };
}
