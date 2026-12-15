"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { adminApi } from "./admin-client";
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

type SettingsResponse = {
  settings: SettingView[];
  masterKeyConfigured: boolean;
};

type R2Field = {
  key: string;
  label: string;
  placeholder: string;
  secret: boolean;
  hint?: string;
  full?: boolean;
};

type R2FieldGroup = {
  id: string;
  title: string;
  hint: string;
  fields: R2Field[];
};

const GROUPS: R2FieldGroup[] = [
  {
    id: "connection",
    title: "接口与凭证",
    hint: "Cloudflare R2 的 S3 兼容接口地址与 API 令牌，发布阅读包时用来上传。",
    fields: [
      {
        key: "R2_ENDPOINT",
        label: "S3 API 地址",
        placeholder: "https://<account-id>.r2.cloudflarestorage.com",
        secret: false,
        full: true,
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
    ],
  },
  {
    id: "location",
    title: "存储位置",
    hint: "阅读包写入哪个 bucket，以及 bucket 内的哪一级目录。",
    fields: [
      {
        key: "R2_BUCKET",
        label: "Bucket",
        placeholder: "picture-book",
        secret: false,
      },
      {
        key: "R2_DIRECTORY",
        label: "目录",
        placeholder: "picture-book/books",
        secret: false,
        hint: "目录是 bucket 内的对象 key 路径，例如 picture-book/books；留空表示 bucket 根目录。",
      },
    ],
  },
];

const FIELD_KEYS = GROUPS.flatMap((group) => group.fields.map((field) => field.key));

function emptyValues() {
  return Object.fromEntries(FIELD_KEYS.map((key) => [key, ""])) as Record<string, string>;
}

export default function AdminR2() {
  const [values, setValues] = useState<Record<string, string>>(emptyValues);
  const [initialValues, setInitialValues] = useState<Record<string, string>>(emptyValues);
  const [masterKeyConfigured, setMasterKeyConfigured] = useState(true);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: "error" | "success"; text: string }>();

  const load = useCallback(async () => {
    const settingsBody = await adminApi<SettingsResponse>("/api/admin/settings");
    const storage = new Map(
      settingsBody.settings
        .filter((setting) => setting.group === "storage")
        .map((setting) => [setting.key, setting.value]),
    );
    const next = Object.fromEntries(FIELD_KEYS.map((key) => [key, storage.get(key) ?? ""])) as Record<string, string>;
    setValues(next);
    setInitialValues(next);
    setMasterKeyConfigured(settingsBody.masterKeyConfigured);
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
      setNotice({ tone: "success", text: "R2 配置已保存，下一次发布立即使用。" });
    } catch (cause) {
      setNotice({ tone: "error", text: cause instanceof Error ? cause.message : "保存 R2 配置失败" });
    } finally {
      setSaving(false);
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
          StoryBloom 使用 S3 API 上传阅读包。配置保存后，绘本所有者可以在绘本阅读页点击「发布到 R2」。
          公开访问域名由阅读器 Worker 配置，两者的目录必须一致。
        </p>
        <form onSubmit={save}>
          <div className={styles.groupStack}>
            {GROUPS.map((group) => (
              <section className={styles.group} key={group.id}>
                <div className={styles.groupHeader}>
                  <h3>{group.title}</h3>
                  <p className={styles.muted}>{group.hint}</p>
                </div>
                <div className={styles.groupGrid}>
                  {group.fields.map((field) => (
                    <label
                      className={field.full ? `${styles.field} ${styles.groupFull}` : styles.field}
                      key={field.key}
                    >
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
                      {field.hint ? <small className={styles.muted}>{field.hint}</small> : null}
                    </label>
                  ))}
                </div>
              </section>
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
    </>
  );
}
