"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDots, House, MagicWand, UserCircle } from "@phosphor-icons/react";

export default function FamilyPlatformNav() {
  const pathname = usePathname();
  if (
    pathname.startsWith("/auth/") ||
    pathname === "/login"
  ) {
    return null;
  }

  const inAccount =
    pathname.startsWith("/me/account") ||
    pathname.startsWith("/me/characters") ||
    pathname.startsWith("/me/settings") ||
    pathname.startsWith("/admin");
  const items = [
    { href: "/#story-creation", label: "创作", icon: MagicWand, active: pathname === "/" },
    { href: "/me", label: "成长", icon: CalendarDots, active: pathname === "/me" || pathname.startsWith("/me/growth") },
    { href: "/me/books", label: "书架", icon: House, active: pathname.startsWith("/me/books") },
    { href: "/me/account", label: "我的", icon: UserCircle, active: inAccount },
  ];

  const english = pathname === "/en" || pathname.startsWith("/en/");
  const navigation = english ? [
    { href: "/en#story-creation", label: "Create", icon: MagicWand, active: pathname === "/en" },
    { href: "/me", label: "Moments", icon: CalendarDots, active: false },
    { href: "/me/books", label: "My books", icon: House, active: false },
    { href: "/me/account", label: "Me", icon: UserCircle, active: inAccount },
  ] : items;

  return (
    <nav className="family-platform-nav" lang={english ? "en" : "zh-CN"} aria-label={english ? "Family story navigation" : "家庭故事平台主导航"}>
      {navigation.map((item) => {
        const Icon = item.icon;
        return (
          <Link
            key={item.label}
            href={item.href}
            aria-current={item.active ? "page" : undefined}
          >
            <Icon aria-hidden="true" weight={item.active ? "fill" : "regular"} />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
