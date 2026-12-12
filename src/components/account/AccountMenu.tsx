"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Books,
  CaretRight,
  GearSix,
  Info,
  ShieldCheck,
  TreeStructure,
  UserCircle,
  UsersThree,
} from "@phosphor-icons/react";
import { useAuth } from "@/hooks/useAuth";
import { buildLoginPath } from "@/lib/auth/return-to";
import styles from "./AccountMenu.module.css";

export default function AccountMenu() {
  const { session, loading } = useAuth();
  const [adminAuthenticated, setAdminAuthenticated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/session", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { authenticated?: boolean } | null) => {
        if (!cancelled) setAdminAuthenticated(Boolean(body?.authenticated));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className={styles.menu}>
      <section>
        <p className={styles.groupLabel}>账号</p>
        <div className={styles.group}>
          <div className={styles.identity}>
            <span className={styles.avatar}>
              <UserCircle size={26} aria-hidden="true" />
            </span>
            <span className={styles.text}>
              <strong>
                {loading ? "正在读取账号" : session?.user.email || "当前设备"}
              </strong>
              <small>
                {session
                  ? "已登录，绘本会同步到云端"
                  : "未登录，绘本只保存在这台设备"}
              </small>
            </span>
            {!loading && !session ? (
              <Link className={styles.loginLink} href={buildLoginPath("/me/account")}>
                登录
              </Link>
            ) : null}
          </div>
        </div>
      </section>

      <section>
        <p className={styles.groupLabel}>我的内容</p>
        <div className={styles.group}>
          <Link className={styles.row} href="/me">
            <span className={styles.icon}>
              <TreeStructure size={20} aria-hidden="true" />
            </span>
            <span className={styles.text}>
              <strong>成长记录</strong>
              <small>看看孩子最近发生的小事</small>
            </span>
            <CaretRight className={styles.caret} aria-hidden="true" />
          </Link>
          <Link className={styles.row} href="/me/books">
            <span className={styles.icon}>
              <Books size={20} aria-hidden="true" />
            </span>
            <span className={styles.text}>
              <strong>我的绘本</strong>
              <small>继续阅读或管理已生成的绘本</small>
            </span>
            <CaretRight className={styles.caret} aria-hidden="true" />
          </Link>
          <Link className={styles.row} href="/me/characters">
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
          <Link className={styles.row} href="/me/settings">
            <span className={styles.icon}>
              <GearSix size={20} aria-hidden="true" />
            </span>
            <span className={styles.text}>
              <strong>数据与隐私</strong>
              <small>导出、同步与账号安全</small>
            </span>
            <CaretRight className={styles.caret} aria-hidden="true" />
          </Link>
          {adminAuthenticated ? (
            <Link className={styles.row} href="/admin">
              <span className={styles.icon}>
                <ShieldCheck size={20} aria-hidden="true" />
              </span>
              <span className={styles.text}>
                <strong>管理后台</strong>
                <small>用户、AI 接口与系统状态</small>
              </span>
              <CaretRight className={styles.caret} aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      </section>

      <section>
        <p className={styles.groupLabel}>关于</p>
        <div className={styles.group}>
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
    </div>
  );
}
