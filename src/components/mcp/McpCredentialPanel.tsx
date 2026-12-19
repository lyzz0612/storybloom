"use client";

import { adminApi } from "@/app/admin/admin-client";
import { ArrowClockwise, Copy, Eye, EyeSlash, Key } from "@phosphor-icons/react";
import { useEffect, useId, useState } from "react";
import styles from "./McpCredentialPanel.module.css";

type Audience = "user" | "admin";

type Credential = {
  maskedKey: string;
  hint: string;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  key?: string;
};

type CredentialResponse = {
  credential: Credential | null;
  masterKeyConfigured: boolean;
};

type Notice = { tone: "error" | "success"; message: string };
type BusyAction = "generate" | "reset" | "reveal" | "copy-key" | "copy-config";

async function request<T>(audience: Audience, query = "", init?: RequestInit): Promise<T> {
  const endpoint = audience === "admin" ? "/api/admin/mcp" : "/api/account/mcp";
  const options: RequestInit = {
    credentials: "same-origin",
    cache: "no-store",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  };
  if (audience === "admin") return adminApi<T>(`${endpoint}${query}`, options);

  const response = await fetch(`${endpoint}${query}`, options);
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(body?.error || `请求失败（${response.status}）`);
  return body as T;
}

function formatDate(value: string | null) {
  if (!value) return "尚未使用";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { hour12: false });
}

function exampleConfig(key: string) {
  return JSON.stringify({
    mcpServers: {
      storybloom: {
        type: "streamable-http",
        url: `${window.location.origin}/api/mcp`,
        headers: { Authorization: `Bearer ${key}` },
      },
    },
  }, null, 2);
}

export default function McpCredentialPanel({ audience }: { audience: Audience }) {
  const titleId = useId();
  const [data, setData] = useState<CredentialResponse>();
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<BusyAction>();
  const [revealed, setRevealed] = useState(false);
  const [notice, setNotice] = useState<Notice>();

  useEffect(() => {
    let current = true;
    setLoading(true);
    setNotice(undefined);
    request<CredentialResponse>(audience)
      .then((body) => {
        if (!current) return;
        setData(body);
        setRevealed(false);
      })
      .catch((cause) => {
        if (!current) return;
        setData(undefined);
        setNotice({
          tone: "error",
          message: cause instanceof Error ? cause.message : "读取 MCP 密钥失败，请稍后重试。",
        });
      })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [audience, attempt]);

  async function requireKey() {
    const credential = data?.credential;
    if (!credential) throw new Error("请先生成 MCP 密钥。");
    if (credential.key) return credential.key;

    const body = await request<CredentialResponse>(audience, "?reveal=1");
    if (!body.credential?.key) throw new Error("未能读取 MCP 密钥，请稍后重试。");
    setData(body);
    return body.credential.key;
  }

  async function toggleReveal() {
    if (busy || !data?.credential) return;
    if (revealed) {
      setRevealed(false);
      return;
    }

    setBusy("reveal");
    setNotice(undefined);
    try {
      await requireKey();
      setRevealed(true);
    } catch (cause) {
      setNotice({
        tone: "error",
        message: cause instanceof Error ? cause.message : "显示密钥失败，请稍后重试。",
      });
    } finally {
      setBusy(undefined);
    }
  }

  async function rotate(reset: boolean) {
    if (busy || !data?.masterKeyConfigured) return;
    if (reset && !window.confirm("重置后，旧密钥会立即失效，已配置的客户端也需要更新。确定要重置 MCP 密钥吗？")) return;

    setBusy(reset ? "reset" : "generate");
    setNotice(undefined);
    try {
      const body = await request<CredentialResponse>(audience, "", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setData(body);
      setRevealed(false);
      setNotice({
        tone: "success",
        message: reset
          ? "MCP 密钥已重置。请复制新密钥并更新客户端配置。"
          : "MCP 密钥已生成。默认以掩码显示，需要时可显式查看。",
      });
    } catch (cause) {
      setNotice({
        tone: "error",
        message: cause instanceof Error ? cause.message : `${reset ? "重置" : "生成"}密钥失败，请稍后重试。`,
      });
    } finally {
      setBusy(undefined);
    }
  }

  async function copy(kind: "copy-key" | "copy-config") {
    if (busy || !data?.credential) return;
    setBusy(kind);
    setNotice(undefined);
    try {
      const key = await requireKey();
      await navigator.clipboard.writeText(kind === "copy-key" ? key : exampleConfig(key));
      setNotice({
        tone: "success",
        message: kind === "copy-key"
          ? "MCP 密钥已复制，请妥善保管。"
          : "Streamable HTTP 示例配置已复制，其中包含完整密钥。",
      });
    } catch (cause) {
      setNotice({
        tone: "error",
        message: cause instanceof Error ? cause.message : "复制失败，请检查浏览器的剪贴板权限。",
      });
    } finally {
      setBusy(undefined);
    }
  }

  const credential = data?.credential;
  const configured = data?.masterKeyConfigured ?? false;
  const disabled = !!busy || !configured;

  return (
    <section className={styles.panel} data-audience={audience} aria-labelledby={titleId}>
      <header className={styles.header}>
        <span className={styles.keyIcon} aria-hidden="true"><Key size={21} /></span>
        <div>
          <h2 id={titleId}>MCP 密钥</h2>
          <p>通过 Streamable HTTP 连接 StoryBloom。请勿将密钥或包含密钥的配置分享给他人。</p>
        </div>
      </header>

      {notice ? (
        <p className={notice.tone === "error" ? styles.error : styles.success}
          role={notice.tone === "error" ? "alert" : "status"}>{notice.message}</p>
      ) : null}

      {loading ? <p className={styles.muted} role="status">正在读取 MCP 密钥…</p> : null}

      {!loading && !data ? (
        <button className={styles.secondaryButton} type="button" onClick={() => setAttempt(value => value + 1)}>
          <ArrowClockwise size={17} aria-hidden="true" />重新读取
        </button>
      ) : null}

      {!loading && data && !configured ? (
        <p className={styles.warning} role="alert">
          未设置 STORYBLOOM_MASTER_KEY，暂时无法生成、重置或查看完整密钥。
        </p>
      ) : null}

      {!loading && data && !credential ? (
        <div className={styles.empty}>
          <strong>尚未生成 MCP 密钥</strong>
          <p>生成后即可在支持 MCP 的客户端中连接自己的 StoryBloom 内容。</p>
          <button className={styles.primaryButton} type="button" disabled={disabled}
            aria-busy={busy === "generate"} onClick={() => void rotate(false)}>
            <Key size={17} aria-hidden="true" />{busy === "generate" ? "正在生成…" : "生成 MCP 密钥"}
          </button>
        </div>
      ) : null}

      {!loading && credential ? (
        <>
          <div className={styles.keyField}>
            <span className={styles.label}>访问密钥</span>
            <div className={styles.secretRow}>
              <code className={styles.secret} aria-label={revealed ? "MCP 密钥原文" : "MCP 密钥掩码"}>
                {revealed && credential.key ? credential.key : credential.maskedKey}
              </code>
              <button className={styles.secondaryButton} type="button" disabled={disabled}
                aria-busy={busy === "reveal"} aria-pressed={revealed} onClick={() => void toggleReveal()}>
                {revealed ? <EyeSlash size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                {busy === "reveal" ? "正在读取…" : revealed ? "隐藏" : "显示"}
              </button>
            </div>
            <small>密钥尾号：{credential.hint}</small>
          </div>

          <dl className={styles.metadata}>
            <div><dt>创建时间</dt><dd>{formatDate(credential.createdAt)}</dd></div>
            <div><dt>更新时间</dt><dd>{formatDate(credential.updatedAt)}</dd></div>
            <div><dt>最近使用</dt><dd>{formatDate(credential.lastUsedAt)}</dd></div>
          </dl>

          <div className={styles.actions}>
            <button className={styles.secondaryButton} type="button" disabled={disabled}
              aria-busy={busy === "copy-key"} onClick={() => void copy("copy-key")}>
              <Copy size={17} aria-hidden="true" />{busy === "copy-key" ? "正在复制…" : "复制密钥"}
            </button>
            <button className={styles.secondaryButton} type="button" disabled={disabled}
              aria-busy={busy === "copy-config"} onClick={() => void copy("copy-config")}>
              <Copy size={17} aria-hidden="true" />{busy === "copy-config" ? "正在复制…" : "复制 Streamable HTTP 配置"}
            </button>
            <button className={styles.dangerButton} type="button" disabled={disabled}
              aria-busy={busy === "reset"} onClick={() => void rotate(true)}>
              <ArrowClockwise size={17} aria-hidden="true" />{busy === "reset" ? "正在重置…" : "重置密钥"}
            </button>
          </div>
          <p className={styles.hint}>复制的示例配置使用当前站点地址和完整 Bearer 密钥；重置后旧配置会立即失效。</p>
        </>
      ) : null}
    </section>
  );
}
