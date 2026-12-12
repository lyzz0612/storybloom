"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import styles from "./AccountMenu.module.css";

type Mode = "user" | "admin";

export default function AccountLogin() {
  const { signInWithPassword } = useAuth();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("user");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function switchMode(next: Mode) {
    setMode(next);
    setError("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (mode === "admin") {
        const response = await fetch("/api/admin/session", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: String(fields.get("password") || "") }),
        });
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        if (!response.ok) throw new Error(body?.error || "登录失败");
        router.replace("/admin");
        return;
      }
      await signInWithPassword(
        String(fields.get("username") || "").trim(),
        String(fields.get("password") || ""),
      );
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "登录失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.loginCard}>
      <h2>{mode === "user" ? "登录账号" : "管理员登录"}</h2>
      <p className={styles.loginHint}>
        {mode === "user"
          ? "账号由管理员创建，没有自助注册。"
          : "只需要管理员口令，不需要普通账号。"}
      </p>
      <form className={styles.loginForm} onSubmit={handleSubmit}>
        {mode === "user" ? (
          <label className={styles.field}>
            账号
            <input name="username" autoComplete="username" required autoFocus />
          </label>
        ) : null}
        <label className={styles.field}>
          密码
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            autoFocus={mode === "admin"}
          />
        </label>
        <button className={styles.submit} type="submit" disabled={busy}>
          {busy ? "正在登录" : mode === "user" ? "登录" : "进入后台"}
        </button>
      </form>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <button
        className={styles.switchMode}
        type="button"
        onClick={() => switchMode(mode === "user" ? "admin" : "user")}
      >
        {mode === "user" ? "管理员登录" : "返回普通用户登录"}
      </button>
    </section>
  );
}
