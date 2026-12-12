"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDots, MagicWand, UserCircle } from "@phosphor-icons/react";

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
    pathname.startsWith("/user/books") ||
    pathname.startsWith("/user/characters") ||
    pathname.startsWith("/user/settings") ||
    pathname.startsWith("/admin");
  const inCreation =
    pathname === "/" ||
    pathname.startsWith("/stories") ||
    pathname.startsWith("/drafts") ||
    pathname.startsWith("/books");
  const inGrowth = pathname === "/growth" || pathname.startsWith("/growth/");
  const items = [
    { href: "/#story-creation", label: "创作", icon: MagicWand, active: inCreation },
    { href: "/growth", label: "成长", icon: CalendarDots, active: inGrowth },
    { href: "/user", label: "我的", icon: UserCircle, active: inAccount },
  ];

  const english = pathname === "/en" || pathname.startsWith("/en/");
  const navigation = english ? [
    { href: "/en#story-creation", label: "Create", icon: MagicWand, active: pathname === "/en" },
    { href: "/growth", label: "Moments", icon: CalendarDots, active: inGrowth },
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
