"use client";

import Link from "next/link";
import { DownloadSimple, SignOut, Trash, UserCircle, WarningCircle } from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import AccountPasswordSettings from "@/components/auth/AccountPasswordSettings";
import { buildLoginPath } from "@/lib/auth/return-to";
import { clearCurrentDeviceData } from "@/lib/account/local-device-data";
import styles from "./AccountSettings.module.css";

type Counts = { stories: number; characters: number; voices: number };
type Notice = { tone: "status" | "error" | "success"; message: string };

function getDownloadFileName(response: Response) {
  const disposition = response.headers.get("content-disposition") || "";
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      // fall through
    }
  }
  return /filename="?([^";]+)"?/i.exec(disposition)?.[1] || "storybloom-export.zip";
}

/** Account page: identity, password, export, delete own content, sign out. */
export default function AccountSettingsPanel() {
  const { session, quota, loading, signOut } = useAuth();
  const [counts, setCounts] = useState<Counts>();
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmLocalClear, setConfirmLocalClear] = useState(false);
  const [notice, setNotice] = useState<Notice>();

  const refreshCounts = useCallback(async () => {
    if (!session) return setCounts(undefined);
    const response = await fetch("/api/account/data", { credentials: "same-origin", cache: "no-store" });
    if (response.ok) setCounts(((await response.json()) as { counts: Counts }).counts);
  }, [session]);

  useEffect(() => {
    void refreshCounts();
  }, [refreshCounts]);

  async function handleExport() {
    setBusy(true);
    setNotice(undefined);
    try {
      const response = await fetch("/api/account/export", { credentials: "same-origin" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || "导出失败，请稍后再试。");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = getDownloadFileName(response);
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setNotice({ tone: "success", message: "数据导出已开始下载。" });
    } catch (cause) {
      setNotice({ tone: "error", message: cause instanceof Error ? cause.message : "导出失败。" });
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteContent() {
    setBusy(true);
    setNotice(undefined);
    try {
      const response = await fetch("/api/account/data", {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: "DELETE_MY_CONTENT" }),
      });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(body?.error || "删除失败，请稍后再试。");
      setConfirmDelete(false);
      await refreshCounts();
      window.dispatchEvent(new Event("storybloom:account-data-dirty"));
      setNotice({ tone: "success", message: "账号中的绘本、家庭角色和录音已全部删除，账号本身保留。" });
    } catch (cause) {
      setNotice({ tone: "error", message: cause instanceof Error ? cause.message : "删除失败。" });
    } finally {
      setBusy(false);
    }
  }

  async function handleClearLocalData() {
    setBusy(true);
    setNotice(undefined);
    try {
      const report = await clearCurrentDeviceData(session?.user.id);
      setConfirmLocalClear(false);
      setNotice({
        tone: report.errors.length ? "status" : "success",
        message: report.errors.length
          ? "本机缓存已尽量清理，个别浏览器数据库仍被其他页面占用，请关闭其他 StoryBloom 页面后重试。"
          : "当前浏览器里的阅读缓存、成长记录与照片已清除。账号中的绘本不受影响。",
      });
    } catch (cause) {
      setNotice({ tone: "error", message: cause instanceof Error ? cause.message : "本地数据清理失败。" });
    } finally {
      setBusy(false);
    }
  }

  if (!loading && !session) {
    return (
      <main className={styles.panel}>
        <section className={styles.card}>
          <h2>请先登录</h2>
          <div className={styles.loginPrompt}>
            <span>登录后可查看、导出或删除自己账号里的内容。</span>
            <Link href={buildLoginPath("/user/settings")}>登录账户</Link>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className={styles.panel}>
      <section className={styles.card}>
        <p className={styles.eyebrow}>ACCOUNT</p>
        <h2>我的账号</h2>
        <div className={styles.identityRow}>
          <span>
            <span className={styles.identityLabel}>用户名</span>
            <strong className={styles.identityValue}>
              {loading ? "正在读取账户状态" : session?.user.displayName || session?.user.username}
            </strong>
          </span>
          <UserCircle size={28} />
        </div>
        {quota ? (
          <p className={styles.hint}>今日已生成 {quota.used} / {quota.limit} 本，剩余 {quota.remaining} 次。</p>
        ) : null}
      </section>

      {session ? <AccountPasswordSettings key={session.user.id} email={session.user.username} /> : null}

      <section className={styles.card}>
        <p className={styles.eyebrow}>MY DATA</p>
        <h2>账号中的内容</h2>
        <div className={styles.stats}>
          <div className={styles.stat}><span>绘本</span><strong>{counts ? `${counts.stories} 本` : "—"}</strong></div>
          <div className={styles.stat}><span>家庭角色</span><strong>{counts ? `${counts.characters} 个` : "—"}</strong></div>
          <div className={styles.stat}><span>家庭录音</span><strong>{counts ? `${counts.voices} 段` : "—"}</strong></div>
        </div>
        <div className={styles.actionRow}>
          <button className={styles.button} disabled={busy || !session} onClick={() => void handleExport()} type="button">
            <DownloadSimple /> {busy ? "处理中" : "导出全部数据（ZIP）"}
          </button>
        </div>
        <p className={styles.smallNote}>导出包含账号信息、全部绘本（含图片）、家庭角色照片与录音。</p>
      </section>

      <section className={styles.card}>
        <p className={styles.eyebrow}>THIS BROWSER</p>
        <h2>当前浏览器缓存</h2>
        <p className={styles.hint}>成长记录与阅读进度保存在当前浏览器里。清理不会影响账号中的绘本与家庭角色。</p>
        {!confirmLocalClear ? (
          <div className={styles.actionRow}>
            <button className={styles.buttonSecondary} onClick={() => setConfirmLocalClear(true)} type="button">
              <Trash /> 清除当前浏览器数据
            </button>
          </div>
        ) : (
          <div className={styles.confirmBox}>
            <p>确认清除当前浏览器中的成长记录、照片、阅读缓存与朗读缓存？此操作不可恢复。</p>
            <div className={styles.confirmActions}>
              <button className={styles.buttonDanger} disabled={busy} onClick={() => void handleClearLocalData()} type="button">确认清除</button>
              <button className={styles.buttonText} disabled={busy} onClick={() => setConfirmLocalClear(false)} type="button">取消</button>
            </div>
          </div>
        )}
      </section>

      <section className={`${styles.card} ${styles.danger}`}>
        <div className={styles.dangerHeader}>
          <span>
            <p className={styles.eyebrow}>DANGER ZONE</p>
            <h2>删除账号中的全部内容</h2>
          </span>
          <WarningCircle size={28} />
        </div>
        <p className={styles.lead}>会永久删除账号里的全部绘本（含图片）、家庭角色照片与录音。账号本身保留；注销账号请联系管理员。</p>
        {!confirmDelete ? (
          <div className={styles.actionRow}>
            <button className={styles.buttonDanger} disabled={!session} onClick={() => setConfirmDelete(true)} type="button">删除全部内容</button>
          </div>
        ) : (
          <div className={styles.confirmBox}>
            <p>此操作不可恢复。建议先导出一份备份。</p>
            <div className={styles.confirmActions}>
              <button className={styles.buttonDanger} disabled={busy} onClick={() => void handleDeleteContent()} type="button">确认删除</button>
              <button className={styles.buttonText} disabled={busy} onClick={() => setConfirmDelete(false)} type="button">取消</button>
            </div>
          </div>
        )}
      </section>

      <section className={styles.card}>
        <p className={styles.eyebrow}>SESSION</p>
        <h2>退出登录</h2>
        <div className={styles.actionRow}>
          <button
            className={styles.buttonSecondary}
            disabled={busy}
            onClick={() => void signOut().then(() => window.location.assign("/"))}
            type="button"
          >
            <SignOut /> 退出登录
          </button>
        </div>
      </section>

      {notice ? <p className={styles[notice.tone]}>{notice.message}</p> : null}
    </main>
  );
}