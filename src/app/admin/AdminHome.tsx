"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CaretRight, ChatText, CloudArrowUp, GearSix, ListMagnifyingGlass, SlidersHorizontal, UsersThree } from "@phosphor-icons/react";
import { adminApi, type AdminUser } from "./admin-client";
import styles from "./admin.module.css";

const MENU = [
  {
    href: "/admin/users",
    label: "用户管理",
    hint: "创建账号、停用、重置密码与每日额度",
    icon: UsersThree,
  },
  {
    href: "/admin/ai",
    label: "AI 配置",
    hint: "接口地址、Key、模型与格式",
    icon: SlidersHorizontal,
  },
  {
    href: "/admin/audit",
    label: "AI 审计",
    hint: "按类别查看最近的提示词与模型输出",
    icon: ListMagnifyingGlass,
  },
  {
    href: "/admin/prompts",
    label: "提示词管理",
    hint: "按类别查看与编辑系统提示词，输出格式内置只读",
    icon: ChatText,
  },
  {
    href: "/admin/r2",
    label: "R2 导出",
    hint: "配置 R2 并把已发布绘本发布给阅读器",
    icon: CloudArrowUp,
  },
  {
    href: "/admin/system",
    label: "系统状态",
    hint: "管理员口令、密钥加密与运行信息",
    icon: GearSix,
  },
];

export default function AdminHome() {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    adminApi<{ users: AdminUser[] }>("/api/admin/users")
      .then((body) => setUsers(body.users))
      .catch((cause) => setError(cause instanceof Error ? cause.message : "读取失败"));
  }, []);

  const totalBooks = users?.reduce((sum, user) => sum + user.storyCount, 0) ?? 0;
  const disabled = users?.filter((user) => user.disabled).length ?? 0;

  return (
    <>
      <section className={styles.mobileMenu} aria-label="后台目录">
        {MENU.map((item) => {
          const Icon = item.icon;
          return (
            <Link className={styles.menuRow} href={item.href} key={item.href}>
              <span className={styles.menuIcon}>
                <Icon size={20} aria-hidden="true" />
              </span>
              <span className={styles.menuText}>
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </span>
              <CaretRight className={styles.menuCaret} aria-hidden="true" />
            </Link>
          );
        })}
      </section>

      <section className={`${styles.card} ${styles.overview}`}>
        <h2>概览</h2>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        <div className={styles.statGrid}>
          <div className={styles.stat}>
            <span className={styles.statValue}>{users ? users.length : "—"}</span>
            <span className={styles.statLabel}>普通用户</span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statValue}>{users ? totalBooks : "—"}</span>
            <span className={styles.statLabel}>已生成绘本</span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statValue}>{users ? disabled : "—"}</span>
            <span className={styles.statLabel}>已停用账号</span>
          </div>
        </div>
      </section>

      <section className={`${styles.card} ${styles.overview}`}>
        <h2>快捷入口</h2>
        <div className={styles.quickGrid}>
          {MENU.map((item) => {
            const Icon = item.icon;
            return (
              <Link className={styles.quickCard} href={item.href} key={item.href}>
                <Icon size={22} aria-hidden="true" />
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </Link>
            );
          })}
        </div>
      </section>
    </>
  );
}
