"use client";

import { useEffect, useState } from "react";
import { ArrowClockwise, Copy, LockKey } from "@phosphor-icons/react";
import { adminApi, formatDate } from "../admin-client";
import shared from "../admin.module.css";
import styles from "./prompts.module.css";

type Prompt = {
  id: string;
  label: string;
  description: string;
  variables: { name: string; hint: string }[];
  system: string;
  defaultSystem: string;
  overridden: boolean;
  updatedAt?: string;
  builtinOutput: string;
  builtinSchema: string;
  timeoutSeconds?: number;
  timeoutDefaultSeconds?: number;
};

export default function AdminPrompts() {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [activeId, setActiveId] = useState("story_prose");
  const [draft, setDraft] = useState("");
  const [timeoutDraft, setTimeoutDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    adminApi<{ prompts: Prompt[] }>("/api/admin/prompts", { cache: "no-store" }).then(data => {
      if (!active) return;
      setPrompts(data.prompts);
      setActiveId(current => {
        const nextId = data.prompts.some(item => item.id === current) ? current : data.prompts[0]?.id ?? "";
        const selected = data.prompts.find(item => item.id === nextId);
        if (selected) {
          setDraft(selected.system);
          setTimeoutDraft(selected.timeoutSeconds ? String(selected.timeoutSeconds) : "");
        }
        return nextId;
      });
      setLoading(false);
    }).catch(cause => {
      if (!active) return;
      setLoading(false);
      setError(cause instanceof Error ? cause.message : "读取提示词失败");
    });
    return () => { active = false; };
  }, [attempt]);

  const active = prompts.find(item => item.id === activeId);
  const timeoutEditable = active?.timeoutDefaultSeconds !== undefined;
  const timeoutDirty = Boolean(active && timeoutEditable &&
    timeoutDraft.trim() !== (active.timeoutSeconds ? String(active.timeoutSeconds) : ""));
  const dirty = active ? draft !== active.system || timeoutDirty : false;

  function select(id: string) {
    const next = prompts.find(item => item.id === id);
    if (!next) return;
    setActiveId(id);
    setDraft(next.system);
    setTimeoutDraft(next.timeoutSeconds ? String(next.timeoutSeconds) : "");
    setNotice("");
    setError("");
  }

  async function save(reset = false) {
    if (!active || busy) return;
    if (!reset && !draft.trim()) { setError("系统消息不能为空。"); return; }
    if (reset && !window.confirm("将恢复为内置默认系统消息，确定继续？")) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body: Record<string, unknown> = { id: active.id };
      if (draft !== active.system) body.system = draft;
      if (timeoutEditable && timeoutDirty) body.timeoutSeconds = timeoutDraft.trim() || null;
      const data = await adminApi<{ prompts: Prompt[] }>("/api/admin/prompts", {
        method: "PUT",
        body: JSON.stringify(reset ? { id: active.id, reset: true } : body),
      });
      setPrompts(data.prompts);
      const next = data.prompts.find(item => item.id === active.id);
      if (next) {
        setDraft(next.system);
        setTimeoutDraft(next.timeoutSeconds ? String(next.timeoutSeconds) : "");
      }
      setNotice(reset ? "已恢复内置默认提示词。" : "提示词与超时时间已保存，下一次调用生效。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function copyBuiltin() {
    if (!active) return;
    try {
      await navigator.clipboard.writeText(
        `${active.builtinSchema}${active.builtinOutput ? `\n\n${active.builtinOutput}` : ""}`,
      );
      setNotice("已复制内置输出格式。");
    } catch {
      setError("无法复制，请手动选择文本。");
    }
  }

  return <section className={`${shared.card} ${styles.prompts}`}>
    <div className={styles.line}>
      <h2>提示词分类</h2>
      <button className={shared.ghost} type="button" disabled={loading} onClick={() => setAttempt(n => n + 1)}>
        <ArrowClockwise size={16} aria-hidden />刷新
      </button>
    </div>
    <div className={styles.filters} role="group" aria-label="提示词类别">
      {prompts.map(item => <button type="button" key={item.id} aria-pressed={item.id === activeId}
        onClick={() => select(item.id)}>{item.label}{item.overridden ? <span>已自定义</span> : null}</button>)}
    </div>
    <p className={shared.muted}><LockKey size={15} aria-hidden /> 系统消息可编辑；文本类输出格式与 JSON Schema 由代码解析决定，生图类输出为图片，均内置且只读。保存后对下一次模型调用生效。</p>
    {loading ? <p role="status">正在读取…</p> : error && !active ? <p className={shared.error} role="alert">{error}</p> : active ? <>
      {notice && <p className={shared.success} role="status">{notice}</p>}
      {error && <p className={shared.error} role="alert">{error}</p>}
      <div className={styles.detailHead}>
        <div>
          <h3>{active.label}</h3>
          <p className={shared.muted}>{active.description}</p>
        </div>
        <span className={styles.chip}>{active.overridden
          ? `已自定义${active.updatedAt ? ` · ${formatDate(active.updatedAt)}` : ""}`
          : active.timeoutSeconds !== undefined ? `超时 ${active.timeoutSeconds} 秒` : "内置默认"}</span>
      </div>
      {active.variables.length > 0 && <p className={shared.muted}>
        可用占位符：{active.variables.map(variable => <code key={variable.name} title={variable.hint}>{`{{${variable.name}}}`}</code>)}
      </p>}
      {timeoutEditable && <label className={shared.field}>
        超时时间（秒）
        <span className={styles.timeoutRow}>
          <input className={styles.timeout} value={timeoutDraft} disabled={busy} inputMode="numeric"
            autoComplete="off" spellCheck={false} placeholder={`默认 ${active.timeoutDefaultSeconds}`}
            onChange={event => setTimeoutDraft(event.target.value.replace(/\D/g, ""))} />
          <small className={shared.muted}>
            留空使用默认 {active.timeoutDefaultSeconds} 秒。超时会中止本次调用并报错，实际耗时可在「调用记录」里查看。
          </small>
        </span>
      </label>}
      <label className={styles.field}>
        {active.builtinSchema.startsWith("图片输出") ? "图片提示词（可编辑）" : "系统消息（可编辑）"}
        <textarea className={styles.system} rows={16} value={draft} disabled={busy} spellCheck={false}
          onChange={event => setDraft(event.target.value)} />
      </label>
      <div className={styles.actions}>
        <button className={shared.button} type="button" disabled={busy || !dirty} onClick={() => void save()}>
          {busy ? "正在保存…" : "保存设置"}
        </button>
        <button className={shared.ghost} type="button" disabled={busy || !dirty} onClick={() => {
          if (!active) return;
          setDraft(active.system);
          setTimeoutDraft(active.timeoutSeconds ? String(active.timeoutSeconds) : "");
        }}>
          放弃修改
        </button>
        {active.overridden && <button className={shared.ghost} type="button" disabled={busy} onClick={() => void save(true)}>
          恢复默认
        </button>}
      </div>
      <section className={styles.builtin}>
        <div className={styles.line}>
          <strong>输出格式（内置，只读）</strong>
          <button className={styles.copy} type="button" onClick={() => void copyBuiltin()}>
            <Copy size={16} aria-hidden />复制
          </button>
        </div>
        <p className={shared.muted}>以下内容与代码解析绑定，不随系统消息编辑而改变；请求时会附加 JSON Schema 系统消息。</p>
        <pre tabIndex={0} aria-label="内置输出格式">{`${active.builtinSchema}${active.builtinOutput ? `\n\n${active.builtinOutput}` : ""}`}</pre>
      </section>
    </> : null}
  </section>;
}
