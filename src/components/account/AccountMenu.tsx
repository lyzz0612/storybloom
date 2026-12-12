"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  BookOpen,
  Books,
  CaretRight,
  GearSix,
  Info,
  SignOut,
  TreeStructure,
  UserCircle,
  UsersThree,
} from "@phosphor-icons/react";
import { useAuth } from "@/hooks/useAuth";
import AccountLogin from "./AccountLogin";
import styles from "./AccountMenu.module.css";

export default function AccountMenu() {
  const { session, loading, signOut } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSignOut() {
    setBusy(true);
    setError("");
    try {
      await signOut();
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "退出失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className={styles.menu}>
        <section className={styles.profileCard}>
          <span className={styles.bigAvatar}>
            <UserCircle size={40} aria-hidden="true" />
          </span>
          <div className={styles.text}>
            <strong>正在读取账号</strong>
            <small>请稍候</small>
          </div>
        </section>
      </div>
    );
  }

  if (!session) {
    return (
      <div className={styles.menu}>
        <section className={styles.profileCard}>
          <span className={`${styles.bigAvatar} ${styles.blankAvatar}`}>
            <UserCircle size={40} aria-hidden="true" />
          </span>
          <div className={styles.text}>
            <strong>未登录</strong>
            <small>登录后，绘本会同步到云端，也能在其它设备继续读</small>
          </div>
        </section>
        <AccountLogin />
      </div>
    );
  }

  return (
    <div className={styles.menu}>
      <section className={styles.profileCard}>
        <span className={styles.bigAvatar}>
          <UserCircle size={40} aria-hidden="true" />
        </span>
        <div className={styles.text}>
          <strong>{session.user.email}</strong>
          <small>已登录，绘本会同步到云端</small>
        </div>
      </section>

      <section>
        <p className={styles.groupLabel}>我的内容</p>
        <div className={styles.group}>
          <Link className={styles.row} href="/growth">
            <span className={styles.icon}>
              <TreeStructure size={20} aria-hidden="true" />
            </span>
            <span className={styles.text}>
              <strong>成长记录</strong>
              <small>看看孩子最近发生的小事</small>
            </span>
            <CaretRight className={styles.caret} aria-hidden="true" />
          </Link>
          <Link className={styles.row} href="/user/books">
            <span className={styles.icon}>
              <Books size={20} aria-hidden="true" />
            </span>
            <span className={styles.text}>
              <strong>故事书架</strong>
              <small>继续阅读或管理已经生成的故事</small>
            </span>
            <CaretRight className={styles.caret} aria-hidden="true" />
          </Link>
          <Link className={styles.row} href="/books">
            <span className={styles.icon}>
              <BookOpen size={20} aria-hidden="true" />
            </span>
            <span className={styles.text}>
              <strong>已发布绘本</strong>
              <small>翻看、导出或继续编辑绘本</small>
            </span>
            <CaretRight className={styles.caret} aria-hidden="true" />
          </Link>
          <Link className={styles.row} href="/user/characters">
            <span className={styles.icon}>
              <UsersThree size={20} aria-hidden="true" />
            </span>
            <span className={styles.text}>
              <strong>家庭角色</strong>
              <small>管理照片、形象与家庭声音</small>
            </span>
            <CaretRight className={styles.caret} aria-hidden="true" />
          </Link>
        </div>
      </section>

      <section>
        <p className={styles.groupLabel}>设置</p>
        <div className={styles.group}>
          <Link className={styles.row} href="/user/settings">
            <span className={styles.icon}>
              <GearSix size={20} aria-hidden="true" />
            </span>
            <span className={styles.text}>
              <strong>数据与隐私</strong>
              <small>导出、同步与账号安全</small>
            </span>
            <CaretRight className={styles.caret} aria-hidden="true" />
          </Link>
          <Link className={styles.row} href="/about">
            <span className={styles.icon}>
              <Info size={20} aria-hidden="true" />
            </span>
            <span className={styles.text}>
              <strong>关于 StoryBloom</strong>
              <small>我们为什么做家庭绘本</small>
            </span>
            <CaretRight className={styles.caret} aria-hidden="true" />
          </Link>
        </div>
      </section>

      <button className={styles.logout} type="button" disabled={busy} onClick={() => void handleSignOut()}>
        <SignOut size={18} aria-hidden="true" />
        {busy ? "正在退出" : "退出登录"}
      </button>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
    </div>
  );
}
