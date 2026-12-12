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
    pathname === "/user" ||
    pathname.startsWith("/user/characters") ||
    pathname.startsWith("/user/settings") ||
    pathname.startsWith("/admin");
  const items = [
    { href: "/#story-creation", label: "创作", icon: MagicWand, active: pathname === "/" },
    { href: "/user/growth", label: "成长", icon: CalendarDots, active: pathname.startsWith("/user/growth") },
    { href: "/user/books", label: "书架", icon: House, active: pathname.startsWith("/user/books") },
    { href: "/user", label: "我的", icon: UserCircle, active: inAccount },
  ];

  const english = pathname === "/en" || pathname.startsWith("/en/");
  const navigation = english ? [
    { href: "/en#story-creation", label: "Create", icon: MagicWand, active: pathname === "/en" },
    { href: "/user/growth", label: "Moments", icon: CalendarDots, active: pathname.startsWith("/user/growth") },
    { href: "/user/books", label: "My books", icon: House, active: pathname.startsWith("/user/books") },
    { href: "/user", label: "Me", icon: UserCircle, active: inAccount },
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
