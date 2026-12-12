"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { adminApi, formatDate, formatDay, type AdminUser } from "./admin-client";
import styles from "./admin.module.css";

export default function AdminUsers() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState<{ tone: "error" | "success"; text: string }>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const body = await adminApi<{ users: AdminUser[] }>("/api/admin/users");
    setUsers(body.users);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load().catch((cause) =>
      setNotice({ tone: "error", text: cause instanceof Error ? cause.message : "读取失败" }),
    );
  }, [load]);

  async function run(action: () => Promise<void>, success?: string) {
    setBusy(true);
    setNotice(undefined);
    try {
      await action();
      await load();
      if (success) setNotice({ tone: "success", text: success });
    } catch (cause) {
      setNotice({ tone: "error", text: cause instanceof Error ? cause.message : "操作失败" });
    } finally {
      setBusy(false);
    }
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const limit = String(fields.get("dailyLimit") || "").trim();
    await run(async () => {
      await adminApi("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({
          username: String(fields.get("username") || ""),
          password: String(fields.get("password") || ""),
          displayName: String(fields.get("displayName") || ""),
          dailyLimit: limit === "" ? null : Number(limit),
        }),
      });
      form.reset();
    }, "用户已创建。");
  }

  function patchUser(user: AdminUser, body: Record<string, unknown>, success: string) {
    return run(async () => {
      await adminApi(`/api/admin/users/${user.id}`, { method: "PATCH", body: JSON.stringify(body) });
    }, success);
  }

  function resetPassword(user: AdminUser) {
    const password = window.prompt(`为「${user.username}」设置新密码（至少 6 位）：`);
    if (!password) return;
    void patchUser(user, { password }, `「${user.username}」的密码已重置，其登录已全部失效。`);
  }

  function changeLimit(user: AdminUser) {
    const value = window.prompt(
      `「${user.username}」每日生成额度（留空表示使用默认值）：`,
      user.dailyLimit === null ? "" : String(user.dailyLimit),
    );
    if (value === null) return;
    void patchUser(user, { dailyLimit: value.trim() === "" ? null : Number(value) }, "额度已更新。");
  }

  function removeUser(user: AdminUser) {
    if (!window.confirm(`删除「${user.username}」？其全部绘本、照片、录音与成长记录会被永久删除。`)) return;
    void run(async () => {
      await adminApi(`/api/admin/users/${user.id}`, { method: "DELETE" });
    }, `「${user.username}」已删除。`);
  }

  return (
    <>
      {notice ? (
        <p className={notice.tone === "error" ? styles.error : styles.success} role="status">
          {notice.text}
        </p>
      ) : null}

      <section className={styles.card}>
        <h2>新建用户</h2>
        <form className={styles.formGrid} onSubmit={handleCreate}>
          <label className={styles.field}>用户名<input name="username" required autoComplete="off" /></label>
          <label className={styles.field}>初始密码<input name="password" type="text" required minLength={6} autoComplete="off" /></label>
          <label className={styles.field}>显示名（可选）<input name="displayName" autoComplete="off" /></label>
          <label className={styles.field}>每日额度（可选）<input name="dailyLimit" type="number" min={0} /></label>
          <button className={styles.button} type="submit" disabled={busy}>创建</button>
        </form>
      </section>

      <section className={styles.card}>
        <h2>用户（{users.length}）</h2>
        {!loaded ? (
          <p className={styles.muted}>正在读取…</p>
        ) : users.length === 0 ? (
          <p className={styles.muted}>还没有用户。</p>
        ) : (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>用户名</th><th>显示名</th><th>状态</th><th>每日额度</th><th>绘本</th><th>创建时间</th><th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => (
                    <tr key={user.id}>
                      <td>{user.username}</td>
                      <td>{user.displayName || "—"}</td>
                      <td>
                        <span className={user.disabled ? styles.badgeOff : styles.badge}>
                          {user.disabled ? "已停用" : "正常"}
                        </span>
                      </td>
                      <td>{user.dailyLimit ?? "默认"}</td>
                      <td>{user.storyCount}</td>
                      <td>{formatDate(user.createdAt)}</td>
                      <td>
                        <div className={styles.actions}>
                          <button className={styles.ghost} disabled={busy} onClick={() => resetPassword(user)} type="button">重置密码</button>
                          <button className={styles.ghost} disabled={busy} onClick={() => changeLimit(user)} type="button">改额度</button>
                          <button
                            className={styles.ghost}
                            disabled={busy}
                            onClick={() => void patchUser(user, { disabled: !user.disabled }, user.disabled ? "已启用。" : "已停用，其登录已全部失效。")}
                            type="button"
                          >
                            {user.disabled ? "启用" : "停用"}
                          </button>
                          <button className={styles.danger} disabled={busy} onClick={() => removeUser(user)} type="button">删除</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className={styles.userCards}>
              {users.map((user) => (
                <article className={styles.userCard} key={user.id}>
                  <div className={styles.userCardHead}>
                    <strong>{user.username}</strong>
                    <span className={user.disabled ? styles.badgeOff : styles.badge}>
                      {user.disabled ? "已停用" : "正常"}
                    </span>
                  </div>
                  <p className={styles.userCardMeta}>
                    {user.displayName || "未设置显示名"} · {user.storyCount} 本绘本 · 额度{" "}
                    {user.dailyLimit ?? "默认"} · {formatDay(user.createdAt)} 创建
                  </p>
                  <div className={styles.actions}>
                    <button className={styles.ghost} disabled={busy} onClick={() => resetPassword(user)} type="button">重置密码</button>
                    <button className={styles.ghost} disabled={busy} onClick={() => changeLimit(user)} type="button">改额度</button>
                    <button
                      className={styles.ghost}
                      disabled={busy}
                      onClick={() => void patchUser(user, { disabled: !user.disabled }, user.disabled ? "已启用。" : "已停用。")}
                      type="button"
                    >
                      {user.disabled ? "启用" : "停用"}
                    </button>
                    <button className={styles.danger} disabled={busy} onClick={() => removeUser(user)} type="button">删除</button>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </section>
    </>
  );
}
