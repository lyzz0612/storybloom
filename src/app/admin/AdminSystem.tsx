"use client";

import { useEffect, useState } from "react";
import { SignOut } from "@phosphor-icons/react";
import { adminApi } from "./admin-client";
import styles from "./admin.module.css";

export default function AdminSystem() {
  const [masterKeyConfigured, setMasterKeyConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    adminApi<{ masterKeyConfigured: boolean }>("/api/admin/ai")
      .then((body) => setMasterKeyConfigured(body.masterKeyConfigured))
      .catch(() => setMasterKeyConfigured(null));
  }, []);

  async function handleLogout() {
    setBusy(true);
    await adminApi("/api/admin/session", { method: "DELETE" }).catch(() => undefined);
    window.location.assign("/admin");
  }

  return (
    <>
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
