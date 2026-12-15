"use client";

import { useEffect, useState } from "react";
import { adminApi, formatDate } from "./admin-client";
import type { JsonCapabilities } from "@/lib/ai/json-chat";
import styles from "./admin.module.css";

type Capability = "text" | "image" | "speech";

type Connection = {
  capability: Capability;
  label: string;
  hint: string;
  formats: string[];
  format: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  maxTokens?: number;
  source: "admin" | "env" | "unset";
  decryptFailed?: boolean;
  capabilities?: JsonCapabilities;
};

const FORMAT_LABELS: Record<string, string> = {
  "openai-chat": "OpenAI Chat 兼容（/chat/completions）",
  "openai-images": "OpenAI 图片兼容（/images/generations）",
  "dashscope-image": "DashScope 多模态",
  "hf-inference": "HuggingFace Inference",
  "gemini-tts": "Gemini 朗读",
};

const SOURCE_LABELS: Record<Connection["source"], string> = {
  admin: "后台已保存",
  env: "继承环境变量",
  unset: "未配置",
};

type Edit = { baseUrl?: string; apiKey?: string; model?: string; format?: string; maxTokens?: string };

export default function AdminAiConfig() {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [masterKeyConfigured, setMasterKeyConfigured] = useState(true);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [busyCap, setBusyCap] = useState<string>("");
  const [notice, setNotice] = useState<{ tone: "error" | "success"; text: string }>();
  const [loading, setLoading] = useState(true);

  function applyBody(body: { connections: Connection[]; masterKeyConfigured: boolean }) {
    setConnections(body.connections);
    setMasterKeyConfigured(body.masterKeyConfigured);
    setLoading(false);
  }

  useEffect(() => {
    adminApi<{ connections: Connection[]; masterKeyConfigured: boolean }>("/api/admin/ai")
      .then(applyBody)
      .catch((cause) => {
        setLoading(false);
        setNotice({ tone: "error", text: cause instanceof Error ? cause.message : "读取失败" });
      });
  }, []);

  function update(capability: Capability, field: keyof Edit, value: string) {
    setEdits((current) => ({
      ...current,
      [capability]: { ...current[capability], [field]: value },
    }));
  }

  async function save(connection: Connection, reset = false) {
    if (reset && !window.confirm("将清除后台保存的文本连接与探测结果，恢复环境变量配置。确定继续？")) return;
    setBusyCap(connection.capability);
    setNotice(undefined);
    try {
      const body = await adminApi<{ connections: Connection[]; masterKeyConfigured: boolean }>(
        "/api/admin/ai",
        {
          method: "PUT",
          body: JSON.stringify(reset ? { capability: connection.capability, reset: true } : {
            capability: connection.capability,
            baseUrl: edits[connection.capability]?.baseUrl ?? connection.baseUrl,
            apiKey: edits[connection.capability]?.apiKey ?? connection.apiKey,
            model: edits[connection.capability]?.model ?? connection.model,
            ...(connection.capability === "text"
              ? { maxTokens: edits.text?.maxTokens ?? (connection.maxTokens ? String(connection.maxTokens) : "") }
              : {}),
            format: edits[connection.capability]?.format ?? connection.format,
          }),
        },
      );
      applyBody(body);
      setEdits((current) => ({ ...current, [connection.capability]: {} }));
      setNotice({ tone: "success", text: reset ? "后台文本配置已清除。" : `${connection.label}已保存，下一次生成即生效。` });
    } catch (cause) {
      setNotice({ tone: "error", text: cause instanceof Error ? cause.message : "保存失败" });
    } finally {
      setBusyCap("");
    }
  }

  if (loading) {
    return <p className={styles.muted}>正在读取配置…</p>;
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
          未设置 STORYBLOOM_MASTER_KEY：可以查看，但无法保存 API Key。
        </p>
      ) : null}

      {connections.map((connection) => {
        const edit = edits[connection.capability] || {};
        const baseUrl = edit.baseUrl ?? connection.baseUrl;
        const apiKey = edit.apiKey ?? connection.apiKey;
        const model = edit.model ?? connection.model;
        const format = edit.format ?? connection.format;
        const dirty = Object.keys(edit).length > 0;
        const text = connection.capability === "text";
        const probe = connection.capabilities;
        const busy = busyCap === connection.capability;
        const reveal = revealed[connection.capability];
        return (
          <section className={styles.card} key={connection.capability}>
            <header className={styles.aiHeader}>
              <div>
                <h2>{connection.label}</h2>
                <p className={styles.muted}>{connection.hint}</p>
              </div>
              <span className={styles.sourceChip}>{SOURCE_LABELS[connection.source]}</span>
            </header>

            {connection.decryptFailed ? (
              <p className={styles.error}>密钥无法解密（主密钥不一致），请重新填写。</p>
            ) : null}

            {text && (
              <div className={styles.probe} aria-live="polite">
                {probe ? <>
                  <strong>已保存配置</strong>
                  <span>结构化输出（JSON Schema）：{probe.structured ? "支持" : "不支持"}</span>
                  <span>JSON 模式：{probe.jsonMode ? "支持" : "不支持"}</span>
                  <time dateTime={probe.checkedAt}>{formatDate(probe.checkedAt)} 探测</time>
                </> : <span>当前配置尚未探测 JSON 输出能力。</span>}
              </div>
            )}

            <div className={styles.aiGrid}>
              <label className={styles.field}>
                接口地址
                <input
                  value={baseUrl}
                  disabled={busy}
                  placeholder="https://api.example.com/v1"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => update(connection.capability, "baseUrl", event.target.value)}
                />
              </label>
              <label className={styles.field}>
                API Key
                <span className={styles.secretRow}>
                  <input
                    type={reveal ? "text" : "password"}
                    value={apiKey}
                    disabled={busy}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => update(connection.capability, "apiKey", event.target.value)}
                  />
                  <button
                    className={styles.ghost}
                    type="button"
                    onClick={() =>
                      setRevealed((current) => ({
                        ...current,
                        [connection.capability]: !current[connection.capability],
                      }))
                    }
                  >
                    {reveal ? "隐藏" : "显示"}
                  </button>
                </span>
              </label>
              <label className={styles.field}>
                模型
                <input
                  value={model}
                  disabled={busy}
                  placeholder="模型名"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => update(connection.capability, "model", event.target.value)}
                />
              </label>
              {connection.formats.length > 1 && (
                <label className={styles.field}>
                  格式
                  <select
                    value={format}
                    disabled={busy}
                    onChange={(event) => update(connection.capability, "format", event.target.value)}
                  >
                    {connection.formats.map((item) => (
                      <option value={item} key={item}>
                        {FORMAT_LABELS[item] || item}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {text && (
                <label className={styles.field}>
                  输出上限（tokens）
                  <input
                    value={edit.maxTokens ?? (connection.maxTokens ? String(connection.maxTokens) : "")}
                    disabled={busy}
                    inputMode="numeric"
                    placeholder="留空 = 不限制，用模型自身上限"
                    autoComplete="off"
                    onChange={(event) => update("text", "maxTokens", event.target.value)}
                  />
                  <small className={styles.muted}>留空时请求不带 max_tokens，由模型按自身上限（常见 128K–200K）决定；设置后所有文本功能统一使用该值。</small>
                </label>
              )}
            </div>

            <div className={styles.aiActions}>
              <button
                className={styles.button}
                type="button"
                disabled={!!busyCap || (!dirty && !text)}
                onClick={() => void save(connection)}
              >
                {busy ? text ? "正在探测并保存…" : "正在保存" : text ? "探测并保存" : "保存"}
              </button>
              {text && connection.source === "admin" && (
                <button type="button" className={styles.ghost} disabled={!!busyCap} onClick={() => void save(connection, true)}>
                  恢复环境变量
                </button>
              )}
              {dirty ? (
                <button
                  className={styles.ghost}
                  type="button"
                  disabled={busy}
                  onClick={() => setEdits((current) => ({ ...current, [connection.capability]: {} }))}
                >
                  放弃修改
                </button>
              ) : null}
            </div>
          </section>
        );
      })}

      <p className={styles.muted}>
        每个能力只需要接口地址、Key、模型和格式，不区分具体平台。旧的平台环境变量仍会自动沿用，保存后以这里的值优先。
      </p>
    </>
  );
}
