"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import styles from "./admin.module.css";

type AdminUser = {
  id: string;
  username: string;
  displayName: string | null;
  disabled: boolean;
  dailyLimit: number | null;
  createdAt: string;
  storyCount: number;
};

type Setting = {
  key: string;
  label: string;
  group: "text" | "image" | "audio";
  secret: boolean;
  value: string;
  source: "admin" | "env" | "unset";
  decryptFailed?: boolean;
};

const GROUP_LABELS: Record<Setting["group"], string> = {
  text: "文本与识别",
  image: "图片生成",
  audio: "朗读与声音",
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(body?.error || `请求失败（${response.status}）`);
  return body as T;
}

function formatDate(value: string) {
  try {
    return new Date(value).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return value;
  }
}

export default function AdminConsole() {
  const [state, setState] = useState<"loading" | "login" | "ready" | "unconfigured">("loading");
  const [loginError, setLoginError] = useState("");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [settings, setSettings] = useState<Setting[]>([]);
  const [masterKeyConfigured, setMasterKeyConfigured] = useState(true);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<{ tone: "error" | "success"; text: string }>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [userBody, settingBody] = await Promise.all([
      api<{ users: AdminUser[] }>("/api/admin/users"),
      api<{ settings: Setting[]; masterKeyConfigured: boolean }>("/api/admin/settings"),
    ]);
    setUsers(userBody.users);
    setSettings(settingBody.settings);
    setMasterKeyConfigured(settingBody.masterKeyConfigured);
    setEdits({});
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const session = await api<{ configured: boolean; authenticated: boolean }>("/api/admin/session");
        if (!session.configured) return setState("unconfigured");
        if (!session.authenticated) return setState("login");
        await load();
        setState("ready");
      } catch {
        setState("login");
      }
    })();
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

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginError("");
    const password = String(new FormData(event.currentTarget).get("password") || "");
    try {
      await api("/api/admin/session", { method: "POST", body: JSON.stringify({ password }) });
      await load();
      setState("ready");
    } catch (cause) {
      setLoginError(cause instanceof Error ? cause.message : "登录失败");
    }
  }

  async function handleLogout() {
    await api("/api/admin/session", { method: "DELETE" }).catch(() => undefined);
    setState("login");
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const limit = String(fields.get("dailyLimit") || "").trim();
    await run(async () => {
      await api("/api/admin/users", {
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
      await api(`/api/admin/users/${user.id}`, { method: "PATCH", body: JSON.stringify(body) });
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
    void patchUser(
      user,
      { dailyLimit: value.trim() === "" ? null : Number(value) },
      "额度已更新。",
    );
  }

  function removeUser(user: AdminUser) {
    if (!window.confirm(`删除「${user.username}」？其全部绘本、照片、录音与成长记录会被永久删除。`)) return;
    void run(async () => {
      await api(`/api/admin/users/${user.id}`, { method: "DELETE" });
    }, `「${user.username}」已删除。`);
  }

  function saveSettingsChanges() {
    const values = Object.fromEntries(
      Object.entries(edits).map(([key, value]) => [key, value.trim() === "" ? null : value]),
    );
    if (Object.keys(values).length === 0) return;
    void run(async () => {
      await api("/api/admin/settings", { method: "PUT", body: JSON.stringify({ values }) });
    }, "配置已保存，下一次生成即使用新配置。");
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice({ tone: "success", text: "已复制。" });
    } catch {
      setNotice({ tone: "error", text: "复制失败，请手动选择复制。" });
    }
  }

  if (state === "loading") {
    return <main className={styles.page}><p className={styles.muted}>正在加载…</p></main>;
  }

  if (state === "unconfigured") {
    return (
      <main className={styles.page}>
        <section className={`${styles.card} ${styles.login}`}>
          <h2>后台未配置</h2>
          <p className={styles.muted}>
            请在容器环境变量中设置 <code>ADMIN_PASSWORD</code>（至少 8 位）与
            <code> ADMIN_COOKIE_SECRET</code>（至少 16 位随机字符），然后重启。
          </p>
        </section>
      </main>
    );
  }

  if (state === "login") {
    return (
      <main className={styles.page}>
        <form className={`${styles.card} ${styles.login}`} onSubmit={handleLogin}>
          <h2>StoryBloom 后台</h2>
          <label className={styles.field}>
            管理员口令
            <input name="password" type="password" autoComplete="current-password" required autoFocus />
          </label>
          <button className={styles.button} type="submit">进入后台</button>
          {loginError && <p className={styles.error} role="alert">{loginError}</p>}
        </form>
      </main>
    );
  }

  const groups = (["text", "image", "audio"] as const).map((group) => ({
    group,
    items: settings.filter((item) => item.group === group),
  }));

  return (
    <main className={styles.page}>
      <div className={styles.inner}>
        <header className={styles.header}>
          <h1>StoryBloom 后台</h1>
          <button className={styles.ghost} type="button" onClick={() => void handleLogout()}>退出后台</button>
        </header>

        {notice && (
          <p className={notice.tone === "error" ? styles.error : styles.success} role="status">
            {notice.text}
          </p>
        )}

        <section className={styles.card}>
          <h2>新建用户</h2>
          <form className={styles.row} onSubmit={handleCreate}>
            <label className={styles.field}>用户名<input name="username" required autoComplete="off" /></label>
            <label className={styles.field}>初始密码<input name="password" type="text" required minLength={6} autoComplete="off" /></label>
            <label className={styles.field}>显示名（可选）<input name="displayName" autoComplete="off" /></label>
            <label className={styles.field}>每日额度（可选）<input name="dailyLimit" type="number" min={0} /></label>
            <button className={styles.button} type="submit" disabled={busy}>创建</button>
          </form>
        </section>

        <section className={styles.card}>
          <h2>用户（{users.length}）</h2>
          {users.length === 0 ? (
            <p className={styles.muted}>还没有用户。</p>
          ) : (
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
          )}
        </section>

        <section className={styles.card}>
          <h2>模型配置</h2>
          <p className={styles.muted}>
            后台保存的值优先于容器环境变量；清空并保存即回退到环境变量。密钥在数据库中加密存储。
          </p>
          {!masterKeyConfigured && (
            <p className={styles.error}>未设置 STORYBLOOM_MASTER_KEY：可以查看，但无法保存密钥类配置。</p>
          )}
          <div className={styles.settingGrid}>
            {groups.map(({ group, items }) => [
              <p className={styles.groupTitle} key={`${group}-title`}>{GROUP_LABELS[group]}</p>,
              ...items.flatMap((item) => {
                const value = edits[item.key] ?? item.value;
                return [
                  <label key={`${item.key}-label`} htmlFor={`setting-${item.key}`}>
                    {item.label}
                    <br />
                    <span className={styles.source}>
                      {item.key} · {item.decryptFailed ? "解密失败（主密钥不一致）" : item.source === "admin" ? "后台" : item.source === "env" ? "环境变量" : "未设置"}
                    </span>
                  </label>,
                  <input
                    key={`${item.key}-input`}
                    id={`setting-${item.key}`}
                    type={item.secret && !revealed[item.key] ? "password" : "text"}
                    value={value}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setEdits((current) => ({ ...current, [item.key]: event.target.value }))}
                  />,
                  <div className={styles.actions} key={`${item.key}-actions`}>
                    {item.secret && (
                      <button
                        className={styles.ghost}
                        type="button"
                        onClick={() => setRevealed((current) => ({ ...current, [item.key]: !current[item.key] }))}
                      >
                        {revealed[item.key] ? "隐藏" : "显示"}
                      </button>
                    )}
                    <button className={styles.ghost} type="button" disabled={!value} onClick={() => void copy(value)}>复制</button>
                  </div>,
                ];
              }),
            ])}
          </div>
          <div className={styles.row}>
            <button className={styles.button} type="button" disabled={busy || Object.keys(edits).length === 0} onClick={saveSettingsChanges}>
              保存配置
            </button>
            {Object.keys(edits).length > 0 && (
              <button className={styles.ghost} type="button" onClick={() => setEdits({})}>放弃修改</button>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}