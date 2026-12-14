"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle, SpinnerGap } from "@phosphor-icons/react";
import { useAuth } from "@/hooks/useAuth";
import { sanitizeReturnTo } from "@/lib/auth/return-to";
import styles from "./AuthForms.module.css";

export type LoginPanelVariant = "default" | "family";

/**
 * Username + password login. Accounts are created by the administrator; there
 * is no self-service sign-up, e-mail code or password-reset mail.
 */
export default function LoginPanel({
  next = "/",
  variant = "default",
}: {
  next?: string;
  variant?: LoginPanelVariant;
}) {
  const { session, loading, error: authError, signInWithPassword } = useAuth();
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  const router = useRouter();
  const returnTo = sanitizeReturnTo(next);
  const family = variant === "family";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("username") || "").trim();
    const password = String(fields.get("password") || "");
    setUsername(name);
    pending.current = true;
    setBusy(true);
    setNotice("");
    try {
      await signInWithPassword(name, password);
      router.replace(returnTo);
      router.refresh();
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "暂时无法登录，请稍后重试。");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="family-login-shell">
      <div className="family-login">
        <Link href="/" className="family-back">
          <ArrowLeft /> 返回首页
        </Link>
        <Link href="/" className="family-login-brand">
          StoryBloom<span>{family ? "家庭角色库" : "我的账户"}</span>
        </Link>
        <p className="family-kicker">
          {family ? "PRIVATE FAMILY LIBRARY" : "YOUR STORYBLOOM ACCOUNT"}
        </p>
        <h1>
          {family ? (
            <>
              把最熟悉的人，<br />写进每一页故事里
            </>
          ) : (
            <>
              登录后，继续管理<br />属于你的故事
            </>
          )}
        </h1>
        <p>
          {family
            ? "保存一次家庭角色，以后只用一句话，就能让孩子和家人一起走进新的绘本冒险。"
            : "用管理员分配的账号登录，即可生成绘本并在任何设备上查看。"}
        </p>

        {session ? (
          <div className="family-mail-sent">
            <CheckCircle size={24} />
            <span>
              已登录为<br />
              <strong>{session.user.displayName || session.user.username}</strong>
            </span>
            <small>
              <Link href={returnTo}>继续前往原页面</Link>
            </small>
          </div>
        ) : (
          <form className={styles.loginForm} onSubmit={handleSubmit}>
            <label>
              <span>用户名</span>
              <input
                disabled={busy || loading}
                type="text"
                required
                defaultValue={username}
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
              />
            </label>
            <label>
              <span>密码</span>
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                required
                disabled={busy || loading}
              />
            </label>
            <button type="submit" disabled={busy || loading}>
              {busy || loading ? <SpinnerGap className="spin" /> : "登录"}
            </button>
          </form>
        )}

        {notice || authError ? (
          <p className="family-error" role="alert">{notice || authError}</p>
        ) : null}
        <small className="family-privacy">
          <span>私</span>账号由管理员创建；忘记密码请联系管理员重置。
        </small>
        <Link className={styles.adminLink} href="/admin" prefetch={false}>管理员登录</Link>
      </div>
      <aside className="family-login-visual" aria-hidden="true">
        <div className="family-orbit family-orbit-one" />
        <div className="family-orbit family-orbit-two" />
        <div className="family-portrait family-portrait-child"><span>孩子</span></div>
        <div className="family-portrait family-portrait-parent"><span>家人</span></div>
        <div className="family-portrait family-portrait-pet"><span>宠物</span></div>
        <div className="family-visual-copy">
          <p>{family ? "一次创建，反复使用" : "登录后开始创作"}</p>
          <strong>
            {family ? (
              <>每个新故事，<br />都有熟悉的人。</>
            ) : (
              <>你的绘本，<br />只属于你的家。</>
            )}
          </strong>
        </div>
      </aside>
    </section>
  );
}
