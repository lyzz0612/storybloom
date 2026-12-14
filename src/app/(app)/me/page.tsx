import Link from "next/link";
import { ArrowUpRight, BookOpen, Files, GearSix, Lightbulb, PenNib, UsersThree } from "@phosphor-icons/react/ssr";
import { requirePageSession } from "@/lib/auth/require-page-session";
import { PageHeader } from "@/ui";
import styles from "@/features/me/Collection.module.css";

export const metadata = { title: "我的 | StoryBloom" };

const collections = [
  { href: "/me/inspirations", title: "我的灵感", icon: Lightbulb },
  { href: "/me/stories", title: "我的故事", icon: PenNib },
  { href: "/me/drafts", title: "我的草稿", icon: Files },
  { href: "/me/books", title: "我的绘本", icon: BookOpen },
  { href: "/me/characters", title: "我的角色", icon: UsersThree },
];

export default async function MePage() {
  const user = await requirePageSession("/me");
  const name = user.displayName || user.username;
  return <main className={styles.container}>
    <PageHeader title="我的" />
    <div className={styles.profile}>
      <span aria-hidden className={styles.initial}>{Array.from(name)[0]}</span>
      <div className={styles.name}><strong>{name}</strong>{user.displayName && <small>@{user.username}</small>}</div>
      <Link className={styles.settings} href="/me/settings"><GearSix size={20} aria-hidden />设置</Link>
    </div>
    <ul className={styles.collections} aria-label="我的内容">
      {collections.map(({ href, title, icon: Icon }) => <li key={href}>
        <Link href={href}>
          <ArrowUpRight size={16} className={styles.arrow} aria-hidden />
          <Icon size={36} weight="duotone" aria-hidden />
          <strong>{title}</strong>
        </Link>
      </li>)}
    </ul>
  </main>;
}
