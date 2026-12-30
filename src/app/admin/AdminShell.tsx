"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  ChatText,
  CloudArrowUp,
  GearSix,
  Key,
  ListMagnifyingGlass,
  Palette,
  SignOut,
  SlidersHorizontal,
  SquaresFour,
  UsersThree,
} from "@phosphor-icons/react";
import { adminApi } from "./admin-client";
import styles from "./admin.module.css";

type Section = "home" | "users" | "ai" | "audit" | "prompts" | "styles" | "r2" | "mcp" | "system";

/** One source of truth for the admin sections: the sidebar and the mobile home menu both read it. */
export const ADMIN_NAV = [
  { href: "/admin", label: "概览", hint: "统计与快捷入口", icon: SquaresFour, key: "home" },
  { href: "/admin/users", label: "用户", hint: "创建账号、停用、重置密码与每日额度", icon: UsersThree, key: "users" },
  { href: "/admin/ai", label: "AI 配置", hint: "接口地址、Key、模型与格式", icon: SlidersHorizontal, key: "ai" },
  { href: "/admin/audit", label: "AI 审计", hint: "按类别查看最近的提示词与模型输出", icon: ListMagnifyingGlass, key: "audit" },
  { href: "/admin/prompts", label: "提示词", hint: "按类别查看与编辑系统提示词", icon: ChatText, key: "prompts" },
  { href: "/admin/styles", label: "样式", hint: "画风预设、版式颜色字体与标签", icon: Palette, key: "styles" },
  { href: "/admin/r2", label: "R2 配置", hint: "配置绘本发布到 R2 的存储连接", icon: CloudArrowUp, key: "r2" },
  { href: "/admin/mcp", label: "MCP", hint: "外部工具与接口密钥", icon: Key, key: "mcp" },
  { href: "/admin/system", label: "系统", hint: "管理员口令、密钥加密与运行信息", icon: GearSix, key: "system" },
] as const;

export default function AdminShell({
  section,
  title,
  children,
}: {
  section: Section;
  title: string;
  children: ReactNode;
}) {
  const [state, setState] = useState<"loading" | "login" | "ready" | "unconfigured">("loading");
  const [loginError, setLoginError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const session = await adminApi<{ configured: boolean; authenticated: boolean }>(
          "/api/admin/session",
        );
        if (!session.configured) return setState("unconfigured");
        setState(session.authenticated ? "ready" : "login");
      } catch {
        setState("login");
      }
    })();
  }, []);

  const handleLogin = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoginError("");
    setBusy(true);
    try {
      const password = String(new FormData(event.currentTarget).get("password") || "");
      await adminApi("/api/admin/session", {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      setState("ready");
    } catch (cause) {
      setLoginError(cause instanceof Error ? cause.message : "登录失败");
    } finally {
      setBusy(false);
    }
  }, []);

  async function handleLogout() {
    await adminApi("/api/admin/session", { method: "DELETE" }).catch(() => undefined);
    setState("login");
  }

  if (state === "loading") {
    return <main className={styles.centerPage}><p className={styles.muted}>正在加载…</p></main>;
  }

  if (state === "unconfigured") {
    return (
      <main className={styles.centerPage}>
        <section className={styles.loginCard}>
          <h1>后台未配置</h1>
          <p className={styles.muted}>
            请在容器环境变量中设置 <code>ADMIN_PASSWORD</code>（至少 8 位）与
            <code>ADMIN_COOKIE_SECRET</code>（至少 16 位随机字符），然后重启。
          </p>
          <Link className={styles.textLink} href="/">返回首页</Link>
        </section>
      </main>
    );
  }

  if (state === "login") {
    return (
      <main className={styles.centerPage}>
        <form className={styles.loginCard} onSubmit={handleLogin}>
          <h1>管理后台</h1>
          <p className={styles.muted}>输入管理员口令进入。管理员与普通用户账号是分开的。</p>
          <label className={styles.field}>
            管理员口令
            <input name="password" type="password" autoComplete="current-password" required autoFocus />
          </label>
          <button className={styles.button} type="submit" disabled={busy}>
            {busy ? "正在进入" : "进入后台"}
          </button>
          {loginError ? <p className={styles.error} role="alert">{loginError}</p> : null}
          <Link className={styles.textLink} href="/me">返回「我的」</Link>
        </form>
      </main>
    );
  }

  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <Link className={styles.brand} href="/admin">
          StoryBloom
          <small>管理后台</small>
        </Link>
        <nav className={styles.nav} aria-label="后台导航">
          {ADMIN_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.key}
                href={item.href}
                className={`${styles.navItem} ${section === item.key ? styles.navItemActive : ""}`}
                aria-current={section === item.key ? "page" : undefined}
              >
                <Icon size={18} aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <Link className={styles.sideNote} href="/me">返回站点</Link>
      </aside>

      <div className={styles.workspace}>
        <header className={styles.topbar}>
          {section === "home" ? (
            <span className={styles.mobileBrand}>管理后台</span>
          ) : (
            <Link className={styles.backLink} href="/admin">‹ 管理后台</Link>
          )}
          <h1>{title}</h1>
          <button className={styles.logout} type="button" onClick={() => void handleLogout()}>
            <SignOut size={16} aria-hidden="true" />
            退出
          </button>
        </header>
        <main className={styles.content}>{children}</main>
      </div>
    </div>
  );
}
