"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import account from "@/components/account/AccountSettings.module.css";
import styles from "./AuthForms.module.css";

/** Changes the signed-in user's password; requires the current one. */
export default function AccountPasswordSettings({ email }: { email: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = useRef(false);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (window.location.hash === "#account-password") heading.current?.focus();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const currentPassword = String(fields.get("current") ?? "");
    const password = String(fields.get("password") ?? "");
    setError("");
    setNotice("");
    if (!password || password !== fields.get("confirm")) {
      setError("两次输入的密码需要一致。");
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      const response = await fetch("/api/auth/password", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, password }),
      });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        setError(body?.error || "密码未保存，请稍后重试。");
        return;
      }
      form.reset();
      setNotice("密码已更新。其他设备上的登录已退出，请用新密码重新登录。");
      router.refresh();
    } catch {
      setError("暂时无法确认密码是否已保存，请检查网络后重试。");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <section id="account-password" className={account.card} aria-labelledby="account-password-title">
    <h2 id="account-password-title" ref={heading} tabIndex={-1}>登录密码</h2>
    <form className={styles.passwordForm} onSubmit={save}>
      <input type="hidden" name="username" autoComplete="username" value={email} />
      <label>当前密码<input name="current" type="password" autoComplete="current-password" required disabled={busy} /></label>
      <label>新密码<input name="password" type="password" autoComplete="new-password" required minLength={6} disabled={busy} /></label>
      <label>确认新密码<input name="confirm" type="password" autoComplete="new-password" required minLength={6} disabled={busy} /></label>
      <button type="submit" className={account.button} disabled={busy}>{busy ? "处理中…" : "保存登录密码"}</button>
    </form>
    {error && <p role="alert" className={account.error}>{error}</p>}
    {notice && <p role="status" className={account.success}>{notice}</p>}
  </section>;
}