"use client";

import { useEffect, useState } from "react";
import { ArrowClockwise, CaretDown, Copy, LockKey } from "@phosphor-icons/react";
import { adminApi, formatDate } from "../admin-client";
import shared from "../admin.module.css";
import styles from "./audit.module.css";

type AuditRecord = {
  id: number;
  category: string;
  model: string;
  mode: string;
  createdAt: string;
  durationMs: number;
  error: string | null;
  output: string;
  messages: { role: string; content: string }[];
};
type Category = { id: string; label: string; count: number };
type AuditResponse = { categories: Category[]; records: AuditRecord[] };
const roles: Record<string, string> = { system: "系统消息", user: "用户消息", assistant: "助手消息" };

function Transcript({ label, text }: { label: string; text: string }) {
  const [notice, setNotice] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("已复制");
    } catch {
      setNotice("无法复制，请手动选择文本。");
    }
  }
  return <section className={styles.block}>
    <div className={styles.line}>
      <strong>{label}</strong>
      <span className={shared.muted} role="status">{notice}</span>
      {text && <button type="button" className={styles.copy} onClick={copy} aria-label={`复制${label}`}>
        <Copy size={16} aria-hidden />复制
      </button>}
    </div>
    {text ? <pre tabIndex={0} aria-label={label}>{text}</pre> : <p className={shared.muted}>无内容</p>}
  </section>;
}

function RecordRow({ record }: { record: AuditRecord }) {
  const [open, setOpen] = useState(false);
  return <details className={styles.record} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      <span className={record.error ? shared.error : shared.success}>{record.error ? "失败" : "成功"}</span>
      <time dateTime={record.createdAt}>{formatDate(record.createdAt)}</time>
      <strong>{record.model}</strong>
      <span>{record.mode}</span>
      <span>{record.durationMs.toLocaleString()} ms</span>
      <CaretDown size={16} aria-hidden />
    </summary>
    {open && <div className={styles.transcript}>
      {record.error && <p className={shared.error}>{record.error}</p>}
      {record.messages.map(({ role, content }, index) => (
        <Transcript key={index} label={roles[role] ?? role} text={content} />
      ))}
      <Transcript label="原始输出" text={record.output} />
    </div>}
  </details>;
}

export default function AdminAudit() {
  const [category, setCategory] = useState("story_prose");
  const [categories, setCategories] = useState<Category[]>([]);
  const [records, setRecords] = useState<AuditRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setRecords([]);
    adminApi<AuditResponse>(`/api/admin/audit?category=${encodeURIComponent(category)}`, {
      cache: "no-store", signal: controller.signal,
    }).then(data => {
      if (controller.signal.aborted) return;
      setCategories(data.categories);
      setRecords(data.records.filter(record => record.category === category).slice(0, 10));
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "读取审计记录失败");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [category, attempt]);

  return <section className={`${shared.card} ${styles.audit}`}>
    <div className={styles.line}>
      <h2>模型调用记录</h2>
      <button className={shared.ghost} type="button" disabled={loading} onClick={() => setAttempt(n => n + 1)}>
        <ArrowClockwise size={16} aria-hidden />刷新
      </button>
    </div>
    <div className={styles.filters} role="group" aria-label="调用类别">
      {categories.map(item => <button type="button" key={item.id} aria-pressed={item.id === category}
        onClick={() => setCategory(item.id)}>{item.label} <span>{item.count}</span></button>)}
    </div>
    <p className={shared.muted}><LockKey size={15} aria-hidden /> 每类最多显示最近 10 条。展开查看提示词和原始输出，复制时请注意保护家庭隐私。</p>
    {loading ? <p role="status">正在读取…</p> : error ? <p className={shared.error} role="alert">{error}</p>
      : !records.length ? <p className={styles.empty}>此类别暂无调用记录</p>
        : <div>{records.map(record => <RecordRow key={record.id} record={record} />)}</div>}
  </section>;
}
