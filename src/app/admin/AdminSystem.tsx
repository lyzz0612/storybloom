"use client";

import { useCallback, useEffect, useState } from "react";
import { SignOut } from "@phosphor-icons/react";
import { adminApi } from "./admin-client";
import styles from "./admin.module.css";

type MediaSweepState = {
  graceDays: number;
  last: { at: string | null; removed: number; bytes: number };
};

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function AdminSystem() {
  const [masterKeyConfigured, setMasterKeyConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [media, setMedia] = useState<MediaSweepState | null>(null);
  const [graceDays, setGraceDays] = useState("");
  const [sweeping, setSweeping] = useState(false);
  const [mediaMessage, setMediaMessage] = useState("");

  const loadMedia = useCallback(async () => {
    const body = await adminApi<MediaSweepState>("/api/admin/media");
    setMedia(body);
    setGraceDays(String(body.graceDays));
  }, []);

  useEffect(() => {
    adminApi<{ masterKeyConfigured: boolean }>("/api/admin/ai")
      .then((body) => setMasterKeyConfigured(body.masterKeyConfigured))
      .catch(() => setMasterKeyConfigured(null));
    void loadMedia().catch(() => setMedia(null));
  }, [loadMedia]);

  async function saveGraceDays() {
    setSweeping(true); setMediaMessage("");
    try {
      await adminApi("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({ values: { MEDIA_ORPHAN_GRACE_DAYS: graceDays.trim() } }),
      });
      await loadMedia();
      setMediaMessage("保留天数已保存，下一轮清理生效。");
    } catch (error) {
      setMediaMessage(error instanceof Error ? error.message : "保存失败。");
    } finally {
      setSweeping(false);
    }
  }

  async function sweepNow() {
    setSweeping(true); setMediaMessage("");
    try {
      const body = await adminApi<{ removed: number; bytes: number }>("/api/admin/media", { method: "POST" });
      await loadMedia();
      setMediaMessage(`已删除 ${body.removed} 个废弃插画，释放 ${formatBytes(body.bytes)}。`);
    } catch (error) {
      setMediaMessage(error instanceof Error ? error.message : "清理失败。");
    } finally {
      setSweeping(false);
    }
  }

  async function handleLogout() {
    setBusy(true);
    await adminApi("/api/admin/session", { method: "DELETE" }).catch(() => undefined);
    window.location.assign("/admin");
  }

  return (
    <>
      <section className={styles.card}>
        <h2>存储维护</h2>
        <p className={styles.muted}>
          重新生成插画会留下旧文件。不再被任何页面引用、且超过保留天数的插画会在每天清理一次；
          保留天数越长，磁盘峰值越高。清理只作用于草稿插画，不会碰已发布绘本与角色参考图。
        </p>
        <label htmlFor="media-grace-days">废弃插画保留天数（1~90）</label>
        <div>
          <input id="media-grace-days" inputMode="numeric" value={graceDays}
            onChange={(event) => setGraceDays(event.target.value)} />
          <button className={styles.primary} type="button" disabled={sweeping} onClick={() => void saveGraceDays()}>
            保存
          </button>
          <button type="button" disabled={sweeping} onClick={() => void sweepNow()}>
            {sweeping ? "处理中" : "立即清理"}
          </button>
        </div>
        <dl className={styles.infoList}>
          <div>
            <dt>上次清理</dt>
            <dd>
              {media?.last.at
                ? `${new Date(media.last.at).toLocaleString("zh-CN")}，删除 ${media.last.removed} 个文件（${formatBytes(media.last.bytes)}）`
                : "尚未执行"}
            </dd>
          </div>
        </dl>
        {mediaMessage && <p className={styles.muted}>{mediaMessage}</p>}
      </section>

      <section className={styles.card}>
        <h2>运行信息</h2>
        <dl className={styles.infoList}>
          <div>
            <dt>管理员口令</dt>
            <dd>由环境变量 <code>ADMIN_PASSWORD</code> 控制，修改后需要重启。</dd>
          </div>
          <div>
            <dt>密钥加密</dt>
            <dd>
              {masterKeyConfigured === null
                ? "正在读取…"
                : masterKeyConfigured
                  ? <>已配置 <code>STORYBLOOM_MASTER_KEY</code>，API Key 与 R2 凭证在数据库中加密保存。</>
                  : <>未配置 <code>STORYBLOOM_MASTER_KEY</code>，无法保存 API Key 与 R2 凭证。</>}
            </dd>
          </div>
          <div>
            <dt>后台会话</dt>
            <dd>登录状态保持 12 小时，修改管理员口令会让所有会话立即失效。</dd>
          </div>
          <div>
            <dt>普通用户</dt>
            <dd>账号由管理员创建，在「用户」页管理，与管理员口令完全分开。</dd>
          </div>
        </dl>
      </section>

      <section className={styles.card}>
        <h2>退出</h2>
        <p className={styles.muted}>退出后需要重新输入管理员口令。</p>
        <div>
          <button className={styles.danger} type="button" disabled={busy} onClick={() => void handleLogout()}>
            <SignOut size={16} aria-hidden="true" />
            {busy ? "正在退出" : "退出后台"}
          </button>
        </div>
      </section>
    </>
  );
}
