"use client";

import Link from "next/link";
import { DownloadSimple, SignOut, Trash, UserCircle } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import AccountPasswordSettings from "@/components/auth/AccountPasswordSettings";
import McpCredentialPanel from "@/components/mcp/McpCredentialPanel";
import { buildLoginPath } from "@/lib/auth/return-to";
import { contentRequest } from "@/lib/client-content";
import { clearCreationTask, stageInspiration } from "@/features/create/session";
import { Button, PageHeader, Toast } from "@/ui";
import AdaptivePanel from "@/shell/AdaptivePanel";
import styles from "./AccountSettings.module.css";

const categories = [
  ["inspirations", "灵感"], ["stories", "故事"], ["drafts", "草稿"],
  ["books", "绘本"], ["characters", "角色"], ["voices", "录音"],
] as const;
type Counts = Record<(typeof categories)[number][0], number>;
type Notice = { tone: "error" | "success"; message: string };

function getDownloadFileName(response: Response) {
  const disposition = response.headers.get("content-disposition") || "";
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  if (encoded) {
    try { return decodeURIComponent(encoded); } catch { /* Fall back to the plain filename. */ }
  }
  return /filename="?([^";]+)"?/i.exec(disposition)?.[1] || "storybloom-export.zip";
}

export default function AccountSettingsPanel() {
  const { session, quota, loading, signOut } = useAuth();
  const [counts, setCounts] = useState<Counts>();
  const [busy, setBusy] = useState<"export" | "delete" | "logout">();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [retry, setRetry] = useState(0);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!session) return;
    let current = true;
    setLoadError(false);
    setCounts(undefined);
    contentRequest<{ counts: Counts }>("account/data")
      .then(body => { if (current) setCounts(body.counts); })
      .catch(() => { if (current) setLoadError(true); });
    return () => { current = false; };
  }, [session, retry]);

  async function run(action: "export" | "delete" | "logout") {
    if (busy) return;
    setBusy(action);
    setNotice(undefined);
    try {
      if (action === "logout") {
        await signOut();
        window.location.replace("/login");
      } else if (action === "delete") {
        const body = await contentRequest<{ counts: Counts }>("account/data", "DELETE", { confirmation: "DELETE_MY_CONTENT" });
        clearCreationTask();
        stageInspiration(null);
        setCounts(body.counts);
        setConfirmDelete(false);
        setNotice({ tone: "success", message: "已删除全部内容，账号仍可正常使用。" });
      } else {
        const response = await fetch("/api/account/export", { credentials: "same-origin", cache: "no-store" });
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          throw new Error(body?.error || "导出失败，请稍后再试。");
        }
        const url = URL.createObjectURL(await response.blob());
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = getDownloadFileName(response);
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setNotice({ tone: "success", message: "已开始下载，请妥善保管包含家庭资料的压缩包。" });
      }
    } catch (cause) {
      setNotice({ tone: "error", message: cause instanceof Error ? cause.message : "操作失败，请稍后重试。" });
    } finally {
      setBusy(undefined);
    }
  }

  if (loading) return <p role="status">正在读取账号…</p>;
  if (!session) return <Link href={buildLoginPath("/me/settings")}>登录后管理账号</Link>;
  const feedback = notice && <Toast tone={notice.tone} onClose={() => setNotice(undefined)}>{notice.message}</Toast>;
  return <main className={styles.panel}>
    <PageHeader title="设置" description="管理账号、安全与家庭资料。" />
    <div className={styles.columns}>
      <div className={styles.column}>
        <section className={styles.card}>
          <h2>我的账号</h2>
          <div className={styles.identity}><UserCircle size={32} aria-hidden /><strong>{session.user.username}</strong></div>
          {quota && (
            <p>
              今日已生成 {quota.used} 次，
              {quota.limit > 0 ? `剩余 ${quota.remaining} 次。` : "当前不限次数。"}
            </p>
          )}
          <Button variant="secondary" disabled={!!busy} onClick={() => void run("logout")}><SignOut />退出登录</Button>
        </section>
        <AccountPasswordSettings key={session.user.id} email={session.user.username} />
        <McpCredentialPanel key={`mcp-${session.user.id}`} audience="user" />
      </div>
      <div className={styles.column}>
        <section className={styles.card}>
          <h2>数据与隐私</h2>
          {loadError ? <Button variant="secondary" onClick={() => setRetry(value => value + 1)}>重新读取数据统计</Button> :
            <dl className={styles.stats}>{categories.map(([key, label]) => (
              <div key={key}><dt>{label}</dt><dd>{counts?.[key] ?? "—"}</dd></div>
            ))}</dl>}
          <p>资料保存在服务器上。导出包含账号信息、灵感、故事、草稿、绘本、角色、照片与录音。</p>
          <Button disabled={!!busy} onClick={() => void run("export")}><DownloadSimple />{busy === "export" ? "正在导出…" : "导出全部数据（ZIP）"}</Button>
        </section>
        {!confirmDelete && feedback}
        <section className={`${styles.card} ${styles.danger}`}>
          <h2>删除全部内容</h2>
          <p>永久删除全部灵感、故事、草稿、绘本、角色及其照片、插画与录音，同时清除阅读进度与个人设置。账号本身保留。</p>
          <Button variant="danger" disabled={!!busy} onClick={() => { setNotice(undefined); setConfirmDelete(true); }}><Trash />删除全部内容</Button>
        </section>
      </div>
    </div>
    {confirmDelete && <AdaptivePanel title="确认删除全部内容？" onClose={() => { if (!busy) setConfirmDelete(false); }}>
      <div className={styles.column}>
        <p>账号「{session.user.username}」的全部内容将从服务器删除，所有设备都会受影响。此操作不可恢复，建议先导出备份。</p>
        {feedback}
        <div className={styles.actions}>
          <Button variant="secondary" disabled={!!busy} onClick={() => { setNotice(undefined); setConfirmDelete(false); }}>取消</Button>
          <Button variant="danger" disabled={!!busy} onClick={() => void run("delete")}>{busy === "delete" ? "正在删除…" : "确认删除"}</Button>
        </div>
      </div>
    </AdaptivePanel>}
  </main>;
}
