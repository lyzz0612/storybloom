"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { adminApi, formatDate } from "./admin-client";
import styles from "./admin.module.css";

type SettingView = {
  key: string;
  label: string;
  group: "text" | "image" | "audio" | "storage";
  secret: boolean;
  value: string;
  source: "admin" | "env" | "unset";
  decryptFailed?: boolean;
};

type R2Book = {
  id: string;
  userId: string;
  title: string;
  ownerUsername: string | null;
  ownerDisplayName: string | null;
  pageCount: number;
  publishedAt: string;
};

type SettingsResponse = {
  settings: SettingView[];
  masterKeyConfigured: boolean;
};

type BooksResponse = {
  books: R2Book[];
  configReady: boolean;
  configError: string | null;
};

const FIELDS = [
  {
    key: "R2_ENDPOINT",
    label: "S3 API 地址",
    placeholder: "https://<account-id>.r2.cloudflarestorage.com",
    secret: false,
  },
  {
    key: "R2_BUCKET",
    label: "Bucket",
    placeholder: "picture-book",
    secret: false,
  },
  {
    key: "R2_ACCESS_KEY_ID",
    label: "Access Key ID",
    placeholder: "R2 API Token 的 Access Key ID",
    secret: true,
  },
  {
    key: "R2_SECRET_ACCESS_KEY",
    label: "Secret Access Key",
    placeholder: "R2 API Token 的 Secret Access Key",
    secret: true,
  },
  {
    key: "R2_DIRECTORY",
    label: "目录",
    placeholder: "picture-book/books",
    secret: false,
  },
] as const;

const FIELD_KEYS = FIELDS.map((field) => field.key);

function emptyValues() {
  return Object.fromEntries(FIELD_KEYS.map((key) => [key, ""])) as Record<string, string>;
}

export default function AdminR2() {
  const [values, setValues] = useState<Record<string, string>>(emptyValues);
  const [initialValues, setInitialValues] = useState<Record<string, string>>(emptyValues);
  const [books, setBooks] = useState<R2Book[]>([]);
  const [configReady, setConfigReady] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [masterKeyConfigured, setMasterKeyConfigured] = useState(true);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exportingId, setExportingId] = useState("");
  const [notice, setNotice] = useState<{ tone: "error" | "success"; text: string }>();

  const load = useCallback(async () => {
    const [settingsBody, booksBody] = await Promise.all([
      adminApi<SettingsResponse>("/api/admin/settings"),
      adminApi<BooksResponse>("/api/admin/r2/books"),
    ]);
    const storage = new Map(
      settingsBody.settings
        .filter((setting) => setting.group === "storage")
        .map((setting) => [setting.key, setting.value]),
    );
    const next = Object.fromEntries(FIELD_KEYS.map((key) => [key, storage.get(key) ?? ""])) as Record<string, string>;
    setValues(next);
    setInitialValues(next);
    setMasterKeyConfigured(settingsBody.masterKeyConfigured);
    setBooks(booksBody.books);
    setConfigReady(booksBody.configReady);
    setConfigError(booksBody.configError);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load().catch((cause) => {
      setLoading(false);
      setNotice({ tone: "error", text: cause instanceof Error ? cause.message : "读取 R2 配置失败" });
    });
  }, [load]);

  const dirty = FIELD_KEYS.some((key) => values[key] !== initialValues[key]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setNotice(undefined);
    try {
      await adminApi<SettingsResponse>("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({ values }),
      });
      await load();
      setNotice({ tone: "success", text: "R2 配置已保存，下一次导出立即使用。" });
    } catch (cause) {
      setNotice({ tone: "error", text: cause instanceof Error ? cause.message : "保存 R2 配置失败" });
    } finally {
      setSaving(false);
    }
  }

  async function publish(book: R2Book) {
    setExportingId(book.id);
    setNotice(undefined);
    try {
      const result = await adminApi<{ bookId: string; keys: string[] }>(
        `/api/admin/r2/books/${encodeURIComponent(book.id)}/export`,
        { method: "POST" },
      );
      setNotice({
        tone: "success",
        text: `《${book.title}》已发布到 R2，共上传 ${result.keys.length} 个对象。`,
      });
    } catch (cause) {
      setNotice({ tone: "error", text: cause instanceof Error ? cause.message : "发布到 R2 失败" });
    } finally {
      setExportingId("");
    }
  }

  if (loading) {
    return <p className={styles.muted}>正在读取 R2 配置…</p>;
  }

  return (
    <>
      {notice ? (
        <p className={notice.tone === "error" ? styles.error : styles.success} role="status">
          {notice.text}
        </p>
      ) : null}
      {!masterKeyConfigured ? (
        <p className={styles.error}>
          未设置 STORYBLOOM_MASTER_KEY：可以查看配置，但无法保存 R2 凭证。
        </p>
      ) : null}

      <section className={styles.card}>
        <h2>R2 配置</h2>
        <p className={styles.muted}>
          StoryBloom 使用 S3 API 上传阅读包。公开访问域名与目录由阅读器 Worker 配置，两者目录必须一致。
        </p>
        <form onSubmit={save}>
          <div className={styles.formGrid}>
            {FIELDS.map((field) => (
              <label className={styles.field} key={field.key}>
                {field.label}
                {field.secret ? (
                  <span className={styles.secretRow}>
                    <input
                      type={revealed[field.key] ? "text" : "password"}
                      value={values[field.key] ?? ""}
                      disabled={saving}
                      placeholder={field.placeholder}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) =>
                        setValues((current) => ({ ...current, [field.key]: event.target.value }))
                      }
                    />
                    <button
                      className={styles.ghost}
                      type="button"
                      onClick={() =>
                        setRevealed((current) => ({
                          ...current,
                          [field.key]: !current[field.key],
                        }))
                      }
                    >
                      {revealed[field.key] ? "隐藏" : "显示"}
                    </button>
                  </span>
                ) : (
                  <input
                    value={values[field.key] ?? ""}
                    disabled={saving}
                    placeholder={field.placeholder}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) =>
                      setValues((current) => ({ ...current, [field.key]: event.target.value }))
                    }
                  />
                )}
                {field.key === "R2_DIRECTORY" ? (
                  <small className={styles.muted}>
                    目录是 bucket 内的对象 key 路径，例如 picture-book/books；留空表示 bucket 根目录。
                  </small>
                ) : null}
              </label>
            ))}
          </div>
          <div className={styles.aiActions} style={{ marginTop: 16 }}>
            <button className={styles.button} type="submit" disabled={saving || !dirty}>
              {saving ? "正在保存…" : "保存 R2 配置"}
            </button>
            {dirty ? (
              <button
                className={styles.ghost}
                type="button"
                disabled={saving}
                onClick={() => setValues({ ...initialValues })}
              >
                放弃修改
              </button>
            ) : null}
          </div>
        </form>
      </section>

      <section className={styles.card}>
        <h2>已发布绘本（{books.length}）</h2>
        {!configReady ? (
          <p className={styles.error}>{configError || "请先完成 R2 配置，再发布绘本。"}</p>
        ) : (
          <p className={styles.muted}>发布只会上传 cover.webp、images.zip、book.json，不会写阅读器索引。</p>
        )}
        {books.length === 0 ? (
          <p className={styles.muted}>还没有已发布绘本。</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>书名</th>
                  <th>所有者</th>
                  <th>内页</th>
                  <th>发布时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {books.map((book) => (
                  <tr key={book.id}>
                    <td>{book.title}</td>
                    <td>{book.ownerDisplayName || book.ownerUsername || book.userId}</td>
                    <td>{book.pageCount}</td>
                    <td>{formatDate(book.publishedAt)}</td>
                    <td>
                      <button
                        className={styles.ghost}
                        type="button"
                        disabled={!configReady || Boolean(exportingId)}
                        onClick={() => void publish(book)}
                      >
                        {exportingId === book.id ? "正在发布…" : "导出到 R2"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
